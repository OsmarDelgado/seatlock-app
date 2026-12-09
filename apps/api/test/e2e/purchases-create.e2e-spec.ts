import { randomUUID } from 'node:crypto';
import type { NestNodeApplication } from '@nestjs/platform-node';
import type { DataSource } from 'typeorm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { CodeGenerator } from '../../src/common/crypto/code-generator.js';
import { MockPaymentGateway } from '../../src/payments/mock-payment.gateway.js';
import { type ChargeOutcome, PAYMENT_GATEWAY, type PaymentGateway } from '../../src/payments/payment-gateway.port.js';
import { assertInventoryInvariant } from '../helpers/assert-inventory-invariant.js';
import { createTestApp } from '../helpers/create-test-app.js';
import { createTestDataSource, truncateAllTables } from '../helpers/database.js';
import { insertTripWithTiers, minutesFromNow } from '../helpers/fixtures.js';
import { countRows, postPurchase, purchaseBody, tierCounters } from '../helpers/purchases.js';

const UNKNOWN_ID = '3f0c1a52-7d4e-4b6a-9c1d-2e5f8a9b0c7d';
const FOLIO_PATTERN = /^SLK-[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}$/;
const TICKET_CODE_PATTERN = /^[0-9A-HJKMNP-TV-Z]{16}$/;

interface PurchaseBody {
    folio: string;
    status: string;
    channel: string;
    trip: { id: string; origin: string; destination: string; departureAt: string };
    items: { tierCode: string; tierName: string; quantity: number; unitPriceCents: number; subtotalCents: number }[];
    tickets?: { code: string; tierCode: string }[];
    totalCents: number;
    currency: string;
    buyer: { name: string; email: string } | null;
    createdAt: string;
    confirmedAt: string | null;
    expiresAt: string;
}

/** A gateway that never answers, to exercise the charge timeout. */
class HangingGateway implements PaymentGateway {
    charge(): Promise<ChargeOutcome> {
        return new Promise<ChargeOutcome>(() => undefined);
    }
}

class ThrowingGateway implements PaymentGateway {
    charge(): Promise<ChargeOutcome> {
        return Promise.reject(new Error('secret provider failure'));
    }
}

describe('POST /api/purchases', () => {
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
                { code: 'GENERAL', name: 'General', priceCents: 45000, capacity: 5 },
                { code: 'PREFERRED', name: 'Preferred', priceCents: 70000, capacity: 3 },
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

    describe('payment succeeded', () => {
        it('confirms the purchase, issues tickets and moves the counters from reserved to sold', async () => {
            const charges = gateway.chargeCount;
            const response = await postPurchase(
                app,
                purchaseBody(tripId, { items: [{ tierCode: 'GENERAL', quantity: 2 }] }),
            );

            expect(response.status).toBe(201);
            expect(response.headers['content-type']).toMatch(/^application\/json/);
            expect(response.headers).not.toHaveProperty('location');
            expect(response.headers).not.toHaveProperty('idempotent-replayed');
            expect(response.headers['x-request-id']).toBeTruthy();
            const body = response.body as PurchaseBody;
            expect(body).toMatchObject({
                status: 'CONFIRMED',
                channel: 'WEB',
                trip: { id: tripId, origin: 'Puebla', destination: 'Oaxaca' },
                items: [
                    {
                        tierCode: 'GENERAL',
                        tierName: 'General',
                        quantity: 2,
                        unitPriceCents: 45000,
                        subtotalCents: 90000,
                    },
                ],
                totalCents: 90000,
                currency: 'MXN',
                buyer: { name: 'Ma*** L.', email: 'm***@example.com' },
            });
            expect(body.folio).toMatch(FOLIO_PATTERN);
            expect(body.confirmedAt).not.toBeNull();
            expect(body.tickets).toHaveLength(2);
            for (const ticket of body.tickets ?? []) {
                expect(ticket.code).toMatch(TICKET_CODE_PATTERN);
                expect(ticket.tierCode).toBe('GENERAL');
            }
            expect(gateway.chargeCount).toBe(charges + 1);
            expect(await tierCounters(dataSource, tripId)).toEqual([
                { code: 'GENERAL', reserved: 0, sold: 2 },
                { code: 'PREFERRED', reserved: 0, sold: 0 },
            ]);
            expect(await countRows(dataSource, 'tickets')).toBe(2);
        });

        it('sells several tiers in one purchase, whatever the order of the items', async () => {
            const response = await postPurchase(
                app,
                purchaseBody(tripId, {
                    items: [
                        { tierCode: 'PREFERRED', quantity: 1 },
                        { tierCode: 'GENERAL', quantity: 2 },
                    ],
                }),
            );

            expect(response.status).toBe(201);
            const body = response.body as PurchaseBody;
            expect(body.totalCents).toBe(2 * 45000 + 70000);
            expect(body.items.map((item) => item.tierCode)).toEqual(['GENERAL', 'PREFERRED']);
            expect(body.tickets?.map((ticket) => ticket.tierCode).sort()).toEqual(['GENERAL', 'GENERAL', 'PREFERRED']);
        });

        it('stores the buyer normalized and the purchase as WEB without a cashier', async () => {
            await postPurchase(
                app,
                purchaseBody(tripId, { buyer: { name: '  Maria Lopez ', email: ' Maria@Example.COM ' } }),
            );

            const rows: { buyer_name: string; buyer_email: string; channel: string; cashier_id: string | null }[] =
                await dataSource.query(`SELECT buyer_name, buyer_email, channel, cashier_id FROM purchases`);
            expect(rows).toEqual([
                { buyer_name: 'Maria Lopez', buyer_email: 'maria@example.com', channel: 'WEB', cashier_id: null },
            ]);
        });
    });

    describe('payment not succeeded', () => {
        it('answers 402 PAYMENT_DECLINED with the folio and releases the reservation', async () => {
            const response = await postPurchase(
                app,
                purchaseBody(tripId, {
                    items: [{ tierCode: 'GENERAL', quantity: 2 }],
                    payment: { token: 'tok_declined' },
                }),
            );

            expect(response.status).toBe(402);
            expect(response.headers['content-type']).toMatch(/^application\/problem\+json/);
            expect(response.body).toMatchObject({
                status: 402,
                code: 'PAYMENT_DECLINED',
                purchaseStatus: 'PAYMENT_FAILED',
            });
            expect((response.body as { folio: string }).folio).toMatch(FOLIO_PATTERN);
            expect(await tierCounters(dataSource, tripId)).toEqual([
                { code: 'GENERAL', reserved: 0, sold: 0 },
                { code: 'PREFERRED', reserved: 0, sold: 0 },
            ]);
            const rows: { status: string; payment_result: string }[] = await dataSource.query(
                `SELECT status, payment_result FROM purchases`,
            );
            expect(rows).toEqual([{ status: 'PAYMENT_FAILED', payment_result: 'DECLINED' }]);
        });

        it('treats an unknown token as declined', async () => {
            const response = await postPurchase(app, purchaseBody(tripId, { payment: { token: 'tok_whatever' } }));

            expect(response.status).toBe(402);
        });

        it('answers 202 and holds the reservation when the outcome is unknown', async () => {
            const response = await postPurchase(
                app,
                purchaseBody(tripId, {
                    items: [{ tierCode: 'GENERAL', quantity: 2 }],
                    payment: { token: 'tok_timeout' },
                }),
            );

            expect(response.status).toBe(202);
            const body = response.body as PurchaseBody;
            expect(body).toMatchObject({ status: 'PENDING_PAYMENT', confirmedAt: null, totalCents: 90000 });
            expect(body).not.toHaveProperty('tickets');
            expect(await tierCounters(dataSource, tripId)).toEqual([
                { code: 'GENERAL', reserved: 2, sold: 0 },
                { code: 'PREFERRED', reserved: 0, sold: 0 },
            ]);
            const rows: { payment_result: string }[] = await dataSource.query(`SELECT payment_result FROM purchases`);
            expect(rows).toEqual([{ payment_result: 'UNKNOWN' }]);
            expect(await countRows(dataSource, 'tickets')).toBe(0);
        });

        it('answers 202 without leaking anything when the provider throws', async () => {
            const failing = await createTestApp([], (builder) =>
                builder.overrideProvider(PAYMENT_GATEWAY).useValue(new ThrowingGateway()),
            );
            try {
                const response = await postPurchase(failing, purchaseBody(tripId));

                expect(response.status).toBe(202);
                expect(JSON.stringify(response.body)).not.toContain('secret');
            } finally {
                await failing.close();
            }
        });
    });

    describe('business errors', () => {
        it('answers 404 TRIP_NOT_FOUND for an unknown trip', async () => {
            const response = await postPurchase(app, purchaseBody(UNKNOWN_ID));

            expect(response.status).toBe(404);
            expect(response.body).toMatchObject({ code: 'TRIP_NOT_FOUND' });
            expect(await countRows(dataSource, 'purchases')).toBe(0);
        });

        it('answers 404 TIER_NOT_FOUND and leaves nothing behind', async () => {
            const response = await postPurchase(
                app,
                purchaseBody(tripId, {
                    items: [
                        { tierCode: 'GENERAL', quantity: 1 },
                        { tierCode: 'VIP', quantity: 1 },
                    ],
                }),
            );

            expect(response.status).toBe(404);
            expect(response.body).toMatchObject({ code: 'TIER_NOT_FOUND' });
            expect(await countRows(dataSource, 'purchases')).toBe(0);
            expect((await tierCounters(dataSource, tripId)).map((tier) => tier.reserved)).toEqual([0, 0]);
        });

        it.each([
            ['inside the sales cutoff', { departureAt: minutesFromNow(20) }],
            ['already departed', { departureAt: minutesFromNow(-60) }],
            ['cancelled', { departureAt: minutesFromNow(24 * 60), status: 'CANCELLED' as const }],
        ])('answers 409 TRIP_NOT_ON_SALE for a trip %s', async (_label, trip) => {
            const closedTrip = await insertTripWithTiers(dataSource, { origin: 'A', destination: 'B', ...trip });

            const response = await postPurchase(app, purchaseBody(closedTrip));

            expect(response.status).toBe(409);
            expect(response.body).toMatchObject({ code: 'TRIP_NOT_ON_SALE' });
            expect(await countRows(dataSource, 'purchases')).toBe(0);
            expect((await tierCounters(dataSource, closedTrip)).map((tier) => tier.reserved)).toEqual([0, 0]);
        });

        it('answers 409 INSUFFICIENT_CAPACITY, rolls everything back and lets the same key retry', async () => {
            const key = randomUUID();
            const tooMany = purchaseBody(tripId, {
                items: [
                    { tierCode: 'GENERAL', quantity: 2 },
                    { tierCode: 'PREFERRED', quantity: 4 },
                ],
            });

            const rejected = await postPurchase(app, tooMany, key);

            expect(rejected.status).toBe(409);
            expect(rejected.body).toMatchObject({ code: 'INSUFFICIENT_CAPACITY' });
            expect(await countRows(dataSource, 'purchases')).toBe(0);
            expect(await tierCounters(dataSource, tripId)).toEqual([
                { code: 'GENERAL', reserved: 0, sold: 0 },
                { code: 'PREFERRED', reserved: 0, sold: 0 },
            ]);

            const retried = await postPurchase(
                app,
                purchaseBody(tripId, {
                    items: [
                        { tierCode: 'GENERAL', quantity: 2 },
                        { tierCode: 'PREFERRED', quantity: 3 },
                    ],
                }),
                key,
            );
            expect(retried.status).toBe(201);
        });

        it('retries the folio inside the savepoint when the generated one already exists', async () => {
            await postPurchase(app, purchaseBody(tripId));
            await dataSource.query(`UPDATE purchases SET folio = $1`, ['SLK-AAAA-BBBB-CCCC']);
            const folios = ['SLK-AAAA-BBBB-CCCC', 'SLK-DDDD-EEEE-FFFF'];
            const forced = await createTestApp([], (builder) =>
                builder.overrideProvider(CodeGenerator).useValue({
                    generateFolio: () => folios.shift() ?? 'SLK-GGGG-HHHH-JJJJ',
                    generateTicketCode: () => randomUUID().replaceAll('-', '').slice(0, 16).toUpperCase(),
                }),
            );
            try {
                const response = await postPurchase(forced, purchaseBody(tripId));

                expect(response.status).toBe(201);
                expect((response.body as PurchaseBody).folio).toBe('SLK-DDDD-EEEE-FFFF');
                expect(folios).toEqual([]);
            } finally {
                await forced.close();
            }
        });
    });

    describe('validation', () => {
        it('rejects a missing Idempotency-Key with 400 IDEMPOTENCY_KEY_REQUIRED', async () => {
            const response = await postPurchase(app, purchaseBody(tripId), null);

            expect(response.status).toBe(400);
            expect(response.body).toMatchObject({ code: 'IDEMPOTENCY_KEY_REQUIRED' });
        });

        it('rejects an Idempotency-Key that is not a UUID with 400 VALIDATION_ERROR', async () => {
            const response = await postPurchase(app, purchaseBody(tripId), 'not-a-uuid');

            expect(response.status).toBe(400);
            expect(response.body).toMatchObject({ code: 'VALIDATION_ERROR' });
        });

        it.each([
            ['an empty items list', { items: [] }],
            ['a zero quantity', { items: [{ tierCode: 'GENERAL', quantity: 0 }] }],
            ['a fractional quantity', { items: [{ tierCode: 'GENERAL', quantity: 1.5 }] }],
            ['a string quantity', { items: [{ tierCode: 'GENERAL', quantity: '1' }] }],
            ['a missing buyer', { buyer: undefined }],
            ['an invalid email', { buyer: { name: 'Maria', email: 'nope' } }],
            ['an empty buyer name', { buyer: { name: '   ', email: 'o@example.com' } }],
            ['a missing payment token', { payment: {} }],
            ['an over-long tier code', { items: [{ tierCode: 'X'.repeat(21), quantity: 1 }] }],
            ['a price in the body', { priceCents: 1 }],
            ['a total in the body', { totalCents: 1 }],
            ['a channel in the body', { channel: 'POS' }],
            ['a cashier in the body', { cashierId: randomUUID() }],
            ['an unknown nested field', { items: [{ tierCode: 'GENERAL', quantity: 1, unitPriceCents: 1 }] }],
        ])('rejects %s with 400 VALIDATION_ERROR', async (_label, overrides) => {
            const response = await postPurchase(app, purchaseBody(tripId, overrides));

            expect(response.status).toBe(400);
            expect(response.body).toMatchObject({ code: 'VALIDATION_ERROR' });
            expect(await countRows(dataSource, 'purchases')).toBe(0);
        });

        it('rejects a trip id that is not a UUID v4', async () => {
            const response = await postPurchase(app, purchaseBody('not-a-uuid'));

            expect(response.status).toBe(400);
            expect(response.body).toMatchObject({ code: 'VALIDATION_ERROR' });
        });

        it('rejects a repeated tier code with 400 VALIDATION_ERROR', async () => {
            const response = await postPurchase(
                app,
                purchaseBody(tripId, {
                    items: [
                        { tierCode: 'GENERAL', quantity: 1 },
                        { tierCode: 'GENERAL', quantity: 1 },
                    ],
                }),
            );

            expect(response.status).toBe(400);
            expect(response.body).toMatchObject({ code: 'VALIDATION_ERROR' });
            expect(await countRows(dataSource, 'purchases')).toBe(0);
        });

        it('rejects more tickets than MAX_TICKETS_PER_PURCHASE', async () => {
            const response = await postPurchase(
                app,
                purchaseBody(tripId, { items: [{ tierCode: 'GENERAL', quantity: 11 }] }),
            );

            expect(response.status).toBe(400);
            expect(response.body).toMatchObject({ code: 'VALIDATION_ERROR' });
        });

        it('rejects more items than MAX_ITEMS_PER_PURCHASE', async () => {
            const items = ['A', 'B', 'C', 'D', 'E', 'F'].map((tierCode) => ({ tierCode, quantity: 1 }));

            const response = await postPurchase(app, purchaseBody(tripId, { items }));

            expect(response.status).toBe(400);
            expect(response.body).toMatchObject({ code: 'VALIDATION_ERROR' });
        });
    });
});

describe('POST /api/purchases with a slow payment provider', () => {
    let app: NestNodeApplication;
    let dataSource: DataSource;
    let previousTimeout: string | undefined;

    beforeAll(async () => {
        previousTimeout = process.env.PAYMENT_TIMEOUT_MS;
        process.env.PAYMENT_TIMEOUT_MS = '50';
        app = await createTestApp([], (builder) =>
            builder.overrideProvider(PAYMENT_GATEWAY).useValue(new HangingGateway()),
        );
        dataSource = await createTestDataSource();
    });

    afterAll(async () => {
        if (previousTimeout === undefined) {
            delete process.env.PAYMENT_TIMEOUT_MS;
        } else {
            process.env.PAYMENT_TIMEOUT_MS = previousTimeout;
        }
        await assertInventoryInvariant(dataSource);
        await dataSource.destroy();
        await app.close();
    });

    it('treats a charge that exceeds PAYMENT_TIMEOUT_MS as UNKNOWN: 202 and the reservation held', async () => {
        await truncateAllTables(dataSource);
        const tripId = await insertTripWithTiers(dataSource, {
            origin: 'Puebla',
            destination: 'Oaxaca',
            departureAt: minutesFromNow(240),
        });

        const response = await postPurchase(app, purchaseBody(tripId));

        expect(response.status).toBe(202);
        expect((await tierCounters(dataSource, tripId)).map((tier) => tier.reserved)).toEqual([1, 0]);
        const rows: { payment_result: string }[] = await dataSource.query(`SELECT payment_result FROM purchases`);
        expect(rows).toEqual([{ payment_result: 'UNKNOWN' }]);
    });
});
