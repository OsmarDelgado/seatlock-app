import { randomUUID } from 'node:crypto';
import type { NestNodeApplication } from '@nestjs/platform-node';
import type { DataSource } from 'typeorm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { MockPaymentGateway } from '../../src/payments/mock-payment.gateway.js';
import { type ChargeOutcome, PAYMENT_GATEWAY, type PaymentGateway } from '../../src/payments/payment-gateway.port.js';
import { assertInventoryInvariant } from '../helpers/assert-inventory-invariant.js';
import { createTestApp } from '../helpers/create-test-app.js';
import { createTestDataSource, truncateAllTables } from '../helpers/database.js';
import { insertTripWithTiers, minutesFromNow } from '../helpers/fixtures.js';
import { countRows, postPurchase, purchaseBody, tierCounters } from '../helpers/purchases.js';

/** A gateway that holds every charge until the test releases it, to keep a request in flight. */
class ControlledGateway implements PaymentGateway {
    charges = 0;
    private release: () => void = () => undefined;
    private signalStarted: () => void = () => undefined;
    readonly started = new Promise<void>((resolve) => {
        this.signalStarted = resolve;
    });
    private readonly gate = new Promise<void>((resolve) => {
        this.release = resolve;
    });

    async charge(): Promise<ChargeOutcome> {
        this.charges += 1;
        this.signalStarted();
        await this.gate;
        return { result: 'SUCCEEDED', reference: 'ref_controlled' };
    }

    open(): void {
        this.release();
    }
}

describe('POST /api/purchases idempotency', () => {
    let app: NestNodeApplication;
    let dataSource: DataSource;
    let gateway: MockPaymentGateway;
    let tripId: string;

    beforeAll(async () => {
        app = await createTestApp();
        dataSource = await createTestDataSource();
        gateway = app.get<MockPaymentGateway>(PAYMENT_GATEWAY);
    });

    beforeEach(async () => {
        await truncateAllTables(dataSource);
        tripId = await insertTripWithTiers(dataSource, {
            origin: 'Puebla',
            destination: 'Oaxaca',
            departureAt: minutesFromNow(240),
            tiers: [
                { code: 'GENERAL', priceCents: 45000, capacity: 5 },
                { code: 'PREFERRED', priceCents: 70000, capacity: 3 },
            ],
        });
    });

    afterEach(async () => {
        await assertInventoryInvariant(dataSource);
    });

    afterAll(async () => {
        await dataSource.destroy();
        await app.close();
    });

    describe('replay', () => {
        it('replays a confirmed purchase: 201, same folio and tickets, Idempotent-Replayed, one charge', async () => {
            const key = randomUUID();
            const body = purchaseBody(tripId, { items: [{ tierCode: 'GENERAL', quantity: 2 }] });
            const original = await postPurchase(app, body, key);
            const charges = gateway.chargeCount;

            const replay = await postPurchase(app, body, key);

            expect(original.status).toBe(201);
            expect(original.headers).not.toHaveProperty('idempotent-replayed');
            expect(replay.status).toBe(201);
            expect(replay.headers['idempotent-replayed']).toBe('true');
            expect(replay.body).toEqual(original.body);
            expect(gateway.chargeCount).toBe(charges);
            expect(await countRows(dataSource, 'purchases')).toBe(1);
            expect(await countRows(dataSource, 'tickets')).toBe(2);
            expect((await tierCounters(dataSource, tripId))[0]).toEqual({ code: 'GENERAL', reserved: 0, sold: 2 });
        });

        it('replays a declined purchase: 402 with the same folio and no new charge', async () => {
            const key = randomUUID();
            const body = purchaseBody(tripId, { payment: { token: 'tok_declined' } });
            const original = await postPurchase(app, body, key);
            const charges = gateway.chargeCount;

            const replay = await postPurchase(app, body, key);

            expect(replay.status).toBe(402);
            expect(replay.headers['idempotent-replayed']).toBe('true');
            expect(replay.headers['content-type']).toMatch(/^application\/problem\+json/);
            expect(replay.body).toMatchObject({
                code: 'PAYMENT_DECLINED',
                purchaseStatus: 'PAYMENT_FAILED',
                folio: (original.body as { folio: string }).folio,
            });
            expect(gateway.chargeCount).toBe(charges);
        });

        it('replays an unknown outcome: 202 and the reservation stays held', async () => {
            const key = randomUUID();
            const body = purchaseBody(tripId, { payment: { token: 'tok_timeout' } });
            const original = await postPurchase(app, body, key);
            const charges = gateway.chargeCount;

            const replay = await postPurchase(app, body, key);

            expect(original.status).toBe(202);
            expect(replay.status).toBe(202);
            expect(replay.headers['idempotent-replayed']).toBe('true');
            expect(replay.body).toEqual(original.body);
            expect(gateway.chargeCount).toBe(charges);
            expect((await tierCounters(dataSource, tripId))[0]).toEqual({ code: 'GENERAL', reserved: 1, sold: 0 });
        });

        it('replays an expired purchase: 409 PURCHASE_EXPIRED', async () => {
            const key = randomUUID();
            const body = purchaseBody(tripId, { payment: { token: 'tok_timeout' } });
            const original = await postPurchase(app, body, key);
            await dataSource.query(`UPDATE purchases SET status = 'EXPIRED'`);
            await dataSource.query(`UPDATE ticket_tiers SET reserved_count = 0`);

            const replay = await postPurchase(app, body, key);

            expect(replay.status).toBe(409);
            expect(replay.headers['idempotent-replayed']).toBe('true');
            expect(replay.body).toMatchObject({
                code: 'PURCHASE_EXPIRED',
                folio: (original.body as { folio: string }).folio,
            });
        });

        it('treats the same purchase written differently as a replay', async () => {
            const key = randomUUID();
            const original = await postPurchase(
                app,
                purchaseBody(tripId, {
                    items: [
                        { tierCode: 'PREFERRED', quantity: 1 },
                        { tierCode: 'GENERAL', quantity: 1 },
                    ],
                    buyer: { name: 'Osmar Medina', email: 'Osmar@Gmail.com' },
                }),
                key,
            );

            const replay = await postPurchase(
                app,
                purchaseBody(tripId, {
                    items: [
                        { tierCode: 'GENERAL', quantity: 1 },
                        { tierCode: 'PREFERRED', quantity: 1 },
                    ],
                    buyer: { name: ' Osmar Medina ', email: ' osmar@gmail.com ' },
                }),
                key,
            );

            expect(replay.status).toBe(201);
            expect(replay.headers['idempotent-replayed']).toBe('true');
            expect((replay.body as { folio: string }).folio).toBe((original.body as { folio: string }).folio);
        });
    });

    describe('reuse of a key', () => {
        it.each([
            ['another quantity', { items: [{ tierCode: 'GENERAL', quantity: 2 }] }],
            ['another tier', { items: [{ tierCode: 'PREFERRED', quantity: 1 }] }],
            ['another buyer', { buyer: { name: 'Ana Perez', email: 'ana@example.com' } }],
            ['another payment token', { payment: { token: 'tok_declined' } }],
        ])('answers 422 IDEMPOTENCY_KEY_REUSED for %s, without charging or reserving', async (_label, overrides) => {
            const key = randomUUID();
            await postPurchase(app, purchaseBody(tripId), key);
            const charges = gateway.chargeCount;

            const reused = await postPurchase(app, purchaseBody(tripId, overrides), key);

            expect(reused.status).toBe(422);
            expect(reused.headers['content-type']).toMatch(/^application\/problem\+json/);
            expect(reused.body).toMatchObject({ status: 422, code: 'IDEMPOTENCY_KEY_REUSED' });
            expect(gateway.chargeCount).toBe(charges);
            expect(await countRows(dataSource, 'purchases')).toBe(1);
            expect((await tierCounters(dataSource, tripId)).map((tier) => tier.sold)).toEqual([1, 0]);
        });

        it('answers 422 for another trip without touching it', async () => {
            const key = randomUUID();
            await postPurchase(app, purchaseBody(tripId), key);
            const otherTrip = await insertTripWithTiers(dataSource, {
                origin: 'Leon',
                destination: 'Colima',
                departureAt: minutesFromNow(300),
            });

            const reused = await postPurchase(app, purchaseBody(otherTrip), key);

            expect(reused.status).toBe(422);
            expect((await tierCounters(dataSource, otherTrip)).map((tier) => tier.reserved)).toEqual([0, 0]);
        });
    });

    describe('request in flight', () => {
        it('answers 409 IDEMPOTENCY_KEY_IN_USE with Retry-After while the first charge is pending', async () => {
            const controlled = new ControlledGateway();
            const blocking = await createTestApp([], (builder) =>
                builder.overrideProvider(PAYMENT_GATEWAY).useValue(controlled),
            );
            try {
                const key = randomUUID();
                const body = purchaseBody(tripId);
                const first = new Promise<{ status: number }>((resolve, reject) => {
                    postPurchase(blocking, body, key).end((error, response) => {
                        if (error) {
                            reject(error instanceof Error ? error : new Error('request failed'));
                        } else {
                            resolve(response);
                        }
                    });
                });
                await controlled.started;

                const second = await postPurchase(blocking, body, key);

                expect(second.status).toBe(409);
                expect(second.headers['retry-after']).toBe('1');
                expect(second.headers['content-type']).toMatch(/^application\/problem\+json/);
                expect(second.body).toMatchObject({ code: 'IDEMPOTENCY_KEY_IN_USE' });
                expect(controlled.charges).toBe(1);

                // A different request under the same key is a reuse (422) even while the first is in flight.
                const different = await postPurchase(
                    blocking,
                    purchaseBody(tripId, { items: [{ tierCode: 'GENERAL', quantity: 2 }] }),
                    key,
                );
                expect(different.status).toBe(422);
                expect(different.body).toMatchObject({ code: 'IDEMPOTENCY_KEY_REUSED' });
                expect(controlled.charges).toBe(1);

                controlled.open();
                expect((await first).status).toBe(201);
                expect(controlled.charges).toBe(1);

                const replay = await postPurchase(blocking, body, key);
                expect(replay.status).toBe(201);
                expect(replay.headers['idempotent-replayed']).toBe('true');
                expect(controlled.charges).toBe(1);
            } finally {
                controlled.open();
                await blocking.close();
            }
        });
    });
});
