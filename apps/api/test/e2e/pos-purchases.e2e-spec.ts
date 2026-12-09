import { randomUUID } from 'node:crypto';
import { Logger } from '@nestjs/common';
import type { NestNodeApplication } from '@nestjs/platform-node';
import type { DataSource } from 'typeorm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, type MockInstance, vi } from 'vitest';
import { hashPosKey } from '../../src/auth/cashier-key.js';
import { MockPaymentGateway } from '../../src/payments/mock-payment.gateway.js';
import { PAYMENT_GATEWAY } from '../../src/payments/payment-gateway.port.js';
import { assertInventoryInvariant } from '../helpers/assert-inventory-invariant.js';
import { fireTogether, listenOnEphemeralPort, tallyStatuses } from '../helpers/concurrent-requests.js';
import { createTestApp } from '../helpers/create-test-app.js';
import { createTestDataSource, truncateAllTables } from '../helpers/database.js';
import { insertCashier, insertTripWithTiers, minutesFromNow } from '../helpers/fixtures.js';
import {
    countRows,
    getPosPurchase,
    postLookup,
    postPosPurchase,
    postPurchase,
    purchaseBody,
    tierCounters,
} from '../helpers/purchases.js';

const ANA_KEY = 'ana-pos-key-0123456789';
const BEA_KEY = 'bea-pos-key-9876543210';
const INACTIVE_KEY = 'inactive-pos-key-0000';
const BUYER_EMAIL = 'Maria@Example.com';
const UNKNOWN_FOLIO = 'SLK-0000-0000-0000';

interface PurchaseBody {
    folio: string;
    status: string;
    channel: string;
    cashier?: { id: string; name: string };
    buyer: { name: string; email: string } | null;
    items: { tierCode: string; quantity: number; unitPriceCents: number; subtotalCents: number }[];
    tickets?: { code: string; tierCode: string }[];
    totalCents: number;
}

interface ProblemBody {
    code: string;
    status: number;
    requestId: string;
    folio?: string;
    purchaseStatus?: string;
    errors?: { field: string }[];
}

interface StoredPurchase {
    channel: string;
    cashier_id: string | null;
    idempotency_scope: string;
    buyer_name: string | null;
    buyer_email: string | null;
    status: string;
}

describe('POS purchases', () => {
    let app: NestNodeApplication;
    let dataSource: DataSource;
    let gateway: MockPaymentGateway;
    let anaId: string;
    let beaId: string;
    let tripId: string;
    let chargesBefore = 0;

    beforeAll(async () => {
        app = await createTestApp();
        dataSource = await createTestDataSource();
        gateway = app.get<MockPaymentGateway>(PAYMENT_GATEWAY);
    });

    beforeEach(async () => {
        await truncateAllTables(dataSource);
        chargesBefore = gateway.chargeCount;
        anaId = await insertCashier(dataSource, { name: 'Ana', apiKey: ANA_KEY });
        beaId = await insertCashier(dataSource, { name: 'Bea', apiKey: BEA_KEY });
        await insertCashier(dataSource, { name: 'Gone', apiKey: INACTIVE_KEY, active: false });
        tripId = await insertTripWithTiers(dataSource, {
            origin: 'Puebla',
            destination: 'Oaxaca',
            departureAt: minutesFromNow(240),
            tiers: [
                { code: 'GENERAL', priceCents: 45000, capacity: 10 },
                { code: 'PREFERRED', priceCents: 70000, capacity: 4 },
            ],
        });
    });

    afterEach(async () => {
        vi.restoreAllMocks();
        await assertInventoryInvariant(dataSource);
    });

    afterAll(async () => {
        await dataSource.destroy();
        await app.close();
    });

    const chargesMade = () => gateway.chargeCount - chargesBefore;

    async function storedPurchases(): Promise<StoredPurchase[]> {
        return dataSource.query(
            `SELECT channel, cashier_id, idempotency_scope, buyer_name, buyer_email, status
             FROM purchases ORDER BY created_at`,
        );
    }

    async function sellAs(key: string, overrides: Record<string, unknown> = {}): Promise<PurchaseBody> {
        const response = await postPosPurchase(app, key, purchaseBody(tripId, overrides));
        expect(response.status).toBeLessThan(300);
        return response.body as PurchaseBody;
    }

    describe('authentication', () => {
        it('answers 401 POS_KEY_REQUIRED on both routes without the header', async () => {
            const post = await postPosPurchase(app, null, purchaseBody(tripId));
            const get = await getPosPurchase(app, null, UNKNOWN_FOLIO);

            for (const response of [post, get]) {
                expect(response.status).toBe(401);
                expect((response.body as ProblemBody).code).toBe('POS_KEY_REQUIRED');
            }
            expect(await countRows(dataSource, 'purchases')).toBe(0);
        });

        it('answers 401 POS_KEY_INVALID on both routes for an unknown key', async () => {
            const post = await postPosPurchase(app, 'not-a-real-key', purchaseBody(tripId));
            const get = await getPosPurchase(app, 'not-a-real-key', UNKNOWN_FOLIO);

            for (const response of [post, get]) {
                expect(response.status).toBe(401);
                expect((response.body as ProblemBody).code).toBe('POS_KEY_INVALID');
            }
            expect(await countRows(dataSource, 'purchases')).toBe(0);
        });

        it('answers 403 CASHIER_INACTIVE on both routes for a deactivated cashier', async () => {
            const post = await postPosPurchase(app, INACTIVE_KEY, purchaseBody(tripId));
            const get = await getPosPurchase(app, INACTIVE_KEY, UNKNOWN_FOLIO);

            for (const response of [post, get]) {
                expect(response.status).toBe(403);
                expect((response.body as ProblemBody).code).toBe('CASHIER_INACTIVE');
            }
            expect(await countRows(dataSource, 'purchases')).toBe(0);
            expect(chargesMade()).toBe(0);
        });

        it('authenticates before validating: a bad body without a key is a 401, not a 400', async () => {
            const response = await postPosPurchase(app, null, { nonsense: true }, null);

            expect(response.status).toBe(401);
        });
    });

    describe('POST /api/pos/purchases', () => {
        it('confirms a sale: 201, Location, unmasked buyer, cashier, tickets and moved counters', async () => {
            const response = await postPosPurchase(
                app,
                ANA_KEY,
                purchaseBody(tripId, { items: [{ tierCode: 'GENERAL', quantity: 2 }] }),
            );

            const body = response.body as PurchaseBody;
            expect(response.status).toBe(201);
            expect(response.headers['content-type']).toMatch(/^application\/json/);
            expect(response.headers['location']).toBe(`/api/pos/purchases/${body.folio}`);
            expect(response.headers['idempotent-replayed']).toBeUndefined();
            expect(body).toMatchObject({
                status: 'CONFIRMED',
                channel: 'POS',
                cashier: { id: anaId, name: 'Ana' },
                buyer: { name: 'Maria Lopez', email: 'maria@example.com' },
                totalCents: 90000,
            });
            expect(body.tickets).toHaveLength(2);
            expect(await tierCounters(dataSource, tripId)).toEqual([
                { code: 'GENERAL', reserved: 0, sold: 2 },
                { code: 'PREFERRED', reserved: 0, sold: 0 },
            ]);
            const [stored] = await storedPurchases();
            expect(stored).toMatchObject({
                channel: 'POS',
                cashier_id: anaId,
                idempotency_scope: `pos:${anaId}`,
                buyer_email: 'maria@example.com',
            });
            expect(chargesMade()).toBe(1);
        });

        it('sells anonymously: no buyer is a 201 with a null buyer', async () => {
            const response = await postPosPurchase(app, ANA_KEY, purchaseBody(tripId, { buyer: undefined }));

            const body = response.body as PurchaseBody;
            expect(response.status).toBe(201);
            expect(body.buyer).toBeNull();
            expect(body.tickets).toHaveLength(1);
            const [stored] = await storedPurchases();
            expect(stored).toMatchObject({ buyer_name: null, buyer_email: null, channel: 'POS' });
        });

        it('answers 402 PAYMENT_DECLINED and releases the capacity', async () => {
            const response = await postPosPurchase(
                app,
                ANA_KEY,
                purchaseBody(tripId, { payment: { token: 'tok_declined' } }),
            );

            const body = response.body as ProblemBody;
            expect(response.status).toBe(402);
            expect(body).toMatchObject({ code: 'PAYMENT_DECLINED', purchaseStatus: 'PAYMENT_FAILED' });
            expect(body.folio).toMatch(/^SLK-/);
            expect(await tierCounters(dataSource, tripId)).toEqual([
                { code: 'GENERAL', reserved: 0, sold: 0 },
                { code: 'PREFERRED', reserved: 0, sold: 0 },
            ]);
        });

        it('answers 202 with Location when the payment outcome is unknown, and holds the seats', async () => {
            const response = await postPosPurchase(
                app,
                ANA_KEY,
                purchaseBody(tripId, { payment: { token: 'tok_timeout' } }),
            );

            const body = response.body as PurchaseBody;
            expect(response.status).toBe(202);
            expect(response.headers['location']).toBe(`/api/pos/purchases/${body.folio}`);
            expect(body).toMatchObject({ status: 'PENDING_PAYMENT', channel: 'POS', cashier: { id: anaId } });
            expect(body).not.toHaveProperty('tickets');
            expect(await tierCounters(dataSource, tripId)).toEqual([
                { code: 'GENERAL', reserved: 1, sold: 0 },
                { code: 'PREFERRED', reserved: 0, sold: 0 },
            ]);

            const polled = await getPosPurchase(app, ANA_KEY, body.folio);
            expect(polled.status).toBe(200);
            expect(polled.body).toMatchObject({ folio: body.folio, status: 'PENDING_PAYMENT' });
        });

        it('answers 409 INSUFFICIENT_CAPACITY and leaves nothing behind', async () => {
            const response = await postPosPurchase(
                app,
                ANA_KEY,
                purchaseBody(tripId, { items: [{ tierCode: 'PREFERRED', quantity: 5 }] }),
            );

            expect(response.status).toBe(409);
            expect((response.body as ProblemBody).code).toBe('INSUFFICIENT_CAPACITY');
            expect(await countRows(dataSource, 'purchases')).toBe(0);
            expect(chargesMade()).toBe(0);
        });

        it('answers 409 TRIP_NOT_ON_SALE inside the sales cutoff', async () => {
            const closing = await insertTripWithTiers(dataSource, {
                origin: 'Puebla',
                destination: 'Oaxaca',
                departureAt: minutesFromNow(10),
                tiers: [{ code: 'GENERAL', priceCents: 45000, capacity: 10 }],
            });

            const response = await postPosPurchase(app, ANA_KEY, purchaseBody(closing));

            expect(response.status).toBe(409);
            expect((response.body as ProblemBody).code).toBe('TRIP_NOT_ON_SALE');
            expect(chargesMade()).toBe(0);
        });

        it('answers 404 for an unknown trip and for an unknown tier', async () => {
            const trip = await postPosPurchase(app, ANA_KEY, purchaseBody(randomUUID()));
            const tier = await postPosPurchase(
                app,
                ANA_KEY,
                purchaseBody(tripId, { items: [{ tierCode: 'VIP', quantity: 1 }] }),
            );

            expect(trip.status).toBe(404);
            expect((trip.body as ProblemBody).code).toBe('TRIP_NOT_FOUND');
            expect(tier.status).toBe(404);
            expect((tier.body as ProblemBody).code).toBe('TIER_NOT_FOUND');
        });

        describe('validation', () => {
            it.each([
                ['a channel', { channel: 'WEB' }],
                ['a cashierId', { cashierId: randomUUID() }],
                ['a cashier', { cashier: { id: randomUUID(), name: 'Mallory' } }],
                ['a price', { priceCents: 1 }],
                ['a total', { totalCents: 1 }],
            ])('rejects a body that carries %s', async (_name, extra) => {
                const response = await postPosPurchase(app, ANA_KEY, purchaseBody(tripId, extra));

                expect(response.status).toBe(400);
                expect((response.body as ProblemBody).code).toBe('VALIDATION_ERROR');
                expect(await countRows(dataSource, 'purchases')).toBe(0);
            });

            it('rejects a price inside an item', async () => {
                const response = await postPosPurchase(
                    app,
                    ANA_KEY,
                    purchaseBody(tripId, { items: [{ tierCode: 'GENERAL', quantity: 1, unitPriceCents: 1 }] }),
                );

                expect(response.status).toBe(400);
            });

            it('requires the Idempotency-Key header', async () => {
                const response = await postPosPurchase(app, ANA_KEY, purchaseBody(tripId), null);

                expect(response.status).toBe(400);
                expect((response.body as ProblemBody).code).toBe('IDEMPOTENCY_KEY_REQUIRED');
            });

            it('rejects an empty items list and a missing payment', async () => {
                const noItems = await postPosPurchase(app, ANA_KEY, purchaseBody(tripId, { items: [] }));
                const noPayment = await postPosPurchase(app, ANA_KEY, purchaseBody(tripId, { payment: undefined }));

                expect(noItems.status).toBe(400);
                expect(noPayment.status).toBe(400);
            });

            it('still validates a buyer that is present', async () => {
                const response = await postPosPurchase(
                    app,
                    ANA_KEY,
                    purchaseBody(tripId, { buyer: { name: 'Maria', email: 'not-an-email' } }),
                );

                expect(response.status).toBe(400);
                const fields = (response.body as ProblemBody).errors?.map((error) => error.field);
                expect(fields).toContain('buyer.email');
            });

            it('rejects a repeated tier code and more tickets than the limit', async () => {
                const repeated = await postPosPurchase(
                    app,
                    ANA_KEY,
                    purchaseBody(tripId, {
                        items: [
                            { tierCode: 'GENERAL', quantity: 1 },
                            { tierCode: 'GENERAL', quantity: 1 },
                        ],
                    }),
                );
                const tooMany = await postPosPurchase(
                    app,
                    ANA_KEY,
                    purchaseBody(tripId, { items: [{ tierCode: 'GENERAL', quantity: 11 }] }),
                );

                expect(repeated.status).toBe(400);
                expect(tooMany.status).toBe(400);
                expect(await countRows(dataSource, 'purchases')).toBe(0);
            });
        });

        describe('idempotency', () => {
            it('replays the same sale: same folio, Idempotent-Replayed and Location, one charge', async () => {
                const key = randomUUID();
                const first = await postPosPurchase(app, ANA_KEY, purchaseBody(tripId), key);
                const replay = await postPosPurchase(app, ANA_KEY, purchaseBody(tripId), key);

                const firstBody = first.body as PurchaseBody;
                expect(first.status).toBe(201);
                expect(replay.status).toBe(201);
                expect((replay.body as PurchaseBody).folio).toBe(firstBody.folio);
                expect(replay.headers['idempotent-replayed']).toBe('true');
                expect(replay.headers['location']).toBe(`/api/pos/purchases/${firstBody.folio}`);
                expect(replay.body).toMatchObject({ channel: 'POS', cashier: { id: anaId, name: 'Ana' } });
                expect(await countRows(dataSource, 'purchases')).toBe(1);
                expect(chargesMade()).toBe(1);
            });

            it('replays a pending sale as 202 with Location', async () => {
                const key = randomUUID();
                const body = purchaseBody(tripId, { payment: { token: 'tok_timeout' } });
                const first = await postPosPurchase(app, ANA_KEY, body, key);
                const replay = await postPosPurchase(app, ANA_KEY, body, key);

                expect(replay.status).toBe(202);
                expect(replay.headers['idempotent-replayed']).toBe('true');
                expect(replay.headers['location']).toBe(first.headers['location']);
                expect(chargesMade()).toBe(1);
            });

            it('answers 422 IDEMPOTENCY_KEY_REUSED when the same key carries another sale', async () => {
                const key = randomUUID();
                await postPosPurchase(app, ANA_KEY, purchaseBody(tripId), key);
                const reused = await postPosPurchase(
                    app,
                    ANA_KEY,
                    purchaseBody(tripId, { items: [{ tierCode: 'GENERAL', quantity: 2 }] }),
                    key,
                );

                expect(reused.status).toBe(422);
                expect((reused.body as ProblemBody).code).toBe('IDEMPOTENCY_KEY_REUSED');
                expect(await countRows(dataSource, 'purchases')).toBe(1);
            });

            it('keeps keys independent per cashier: the same key sells twice', async () => {
                const key = randomUUID();
                const ana = await postPosPurchase(app, ANA_KEY, purchaseBody(tripId), key);
                const bea = await postPosPurchase(app, BEA_KEY, purchaseBody(tripId), key);

                expect(ana.status).toBe(201);
                expect(bea.status).toBe(201);
                expect((ana.body as PurchaseBody).folio).not.toBe((bea.body as PurchaseBody).folio);
                expect(bea.headers['idempotent-replayed']).toBeUndefined();
                const scopes = (await storedPurchases()).map((purchase) => purchase.idempotency_scope).sort();
                expect(scopes).toEqual([`pos:${anaId}`, `pos:${beaId}`].sort());
                expect(chargesMade()).toBe(2);
            });

            it('keeps keys independent between the web and the POS', async () => {
                const key = randomUUID();
                const web = await postPurchase(app, purchaseBody(tripId), key);
                const pos = await postPosPurchase(app, ANA_KEY, purchaseBody(tripId), key);

                expect(web.status).toBe(201);
                expect(pos.status).toBe(201);
                expect(pos.headers['idempotent-replayed']).toBeUndefined();
                expect((web.body as PurchaseBody).folio).not.toBe((pos.body as PurchaseBody).folio);
                expect(web.headers['location']).toBeUndefined();
                expect((web.body as PurchaseBody).channel).toBe('WEB');
                expect(web.body).not.toHaveProperty('cashier');
            });
        });
    });

    describe('GET /api/pos/purchases/:folio', () => {
        it('returns the cashier own sale, unmasked, with its tickets', async () => {
            const sold = await sellAs(ANA_KEY, { items: [{ tierCode: 'GENERAL', quantity: 2 }] });

            const response = await getPosPurchase(app, ANA_KEY, sold.folio);

            expect(response.status).toBe(200);
            expect(response.body).toMatchObject({
                folio: sold.folio,
                status: 'CONFIRMED',
                channel: 'POS',
                cashier: { id: anaId, name: 'Ana' },
                buyer: { name: 'Maria Lopez', email: 'maria@example.com' },
            });
            expect((response.body as PurchaseBody).tickets).toHaveLength(2);
        });

        it('returns an anonymous sale with a null buyer', async () => {
            const sold = await sellAs(ANA_KEY, { buyer: undefined });

            const response = await getPosPurchase(app, ANA_KEY, sold.folio);

            expect(response.status).toBe(200);
            expect((response.body as PurchaseBody).buyer).toBeNull();
        });

        it('accepts a folio in lower case', async () => {
            const sold = await sellAs(ANA_KEY);

            const response = await getPosPurchase(app, ANA_KEY, sold.folio.toLowerCase());

            expect(response.status).toBe(200);
        });

        it('hides another cashier sale, a web purchase and an unknown folio behind the same 404', async () => {
            const anas = await sellAs(ANA_KEY);
            const webPurchase = await postPurchase(app, purchaseBody(tripId));
            const webFolio = (webPurchase.body as PurchaseBody).folio;

            const otherCashier = await getPosPurchase(app, BEA_KEY, anas.folio);
            const web = await getPosPurchase(app, ANA_KEY, webFolio);
            const unknown = await getPosPurchase(app, ANA_KEY, UNKNOWN_FOLIO);

            const strip = (response: { body: unknown }) => {
                const { requestId, ...problem } = response.body as ProblemBody;
                return { requestId, problem };
            };
            for (const response of [otherCashier, web, unknown]) {
                expect(response.status).toBe(404);
                expect(response.headers['content-type']).toMatch(/^application\/problem\+json/);
                expect(response.body).toMatchObject({ code: 'PURCHASE_NOT_FOUND' });
            }
            const expected = JSON.stringify(strip(unknown).problem);
            expect(JSON.stringify(strip(otherCashier).problem)).toBe(expected);
            expect(JSON.stringify(strip(web).problem)).toBe(expected);
            expect(expected).not.toContain(anas.folio);
            expect(expected).not.toContain(webFolio);
            expect(strip(otherCashier).requestId).not.toBe(strip(unknown).requestId);
        });

        it('rejects a malformed folio with 400 VALIDATION_ERROR, like the web lookup', async () => {
            const response = await getPosPurchase(app, ANA_KEY, 'SLK-123');

            expect(response.status).toBe(400);
            expect((response.body as ProblemBody).code).toBe('VALIDATION_ERROR');
        });

        it('never leaks a POS purchase through the public lookup, even with a buyer email recorded', async () => {
            const sold = await sellAs(ANA_KEY);
            const [stored] = await storedPurchases();
            expect(stored.buyer_email).toBe('maria@example.com');

            const lookup = await postLookup(app, { folio: sold.folio, email: BUYER_EMAIL });

            expect(lookup.status).toBe(404);
            expect(lookup.body).toMatchObject({ code: 'PURCHASE_NOT_FOUND' });
            expect(JSON.stringify(lookup.body)).not.toContain('Ana');
        });
    });

    describe('channel and cashier come from the server', () => {
        it('stores the authenticated cashier for each sale', async () => {
            await sellAs(ANA_KEY);
            await sellAs(BEA_KEY);

            const stored = await storedPurchases();
            expect(stored.map((purchase) => purchase.cashier_id).sort()).toEqual([anaId, beaId].sort());
            expect(stored.every((purchase) => purchase.channel === 'POS')).toBe(true);
        });

        it('stores web purchases as WEB without a cashier', async () => {
            await postPurchase(app, purchaseBody(tripId));

            const [stored] = await storedPurchases();
            expect(stored).toMatchObject({ channel: 'WEB', cashier_id: null, idempotency_scope: 'web' });
        });
    });

    describe('logs', () => {
        let logs: MockInstance<Logger['log']>;
        let warnings: MockInstance<Logger['warn']>;

        beforeEach(() => {
            logs = vi.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
            warnings = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
        });

        it('records the channel and the cashier, never the key, the buyer or the payment token', async () => {
            await sellAs(ANA_KEY);
            await sellAs(ANA_KEY, { payment: { token: 'tok_timeout' } });

            expect(logs).toHaveBeenCalledWith(
                expect.objectContaining({ event: 'purchase.confirmed', channel: 'POS', cashierId: anaId }),
            );
            expect(warnings).toHaveBeenCalledWith(
                expect.objectContaining({ event: 'purchase.payment_unknown', channel: 'POS', cashierId: anaId }),
            );
            const surfaced = JSON.stringify([logs.mock.calls, warnings.mock.calls]).toLowerCase();
            for (const secret of [
                ANA_KEY,
                hashPosKey(ANA_KEY),
                'maria@example.com',
                'maria lopez',
                'tok_success',
                'tok_timeout',
            ]) {
                expect(surfaced).not.toContain(secret.toLowerCase());
            }
        });
    });

    describe('concurrency', () => {
        it('never oversells: 10 simultaneous sales from two cashiers against 5 seats', async () => {
            const scarceTrip = await insertTripWithTiers(dataSource, {
                origin: 'Puebla',
                destination: 'Oaxaca',
                departureAt: minutesFromNow(240),
                tiers: [{ code: 'GENERAL', priceCents: 45000, capacity: 5 }],
            });
            await listenOnEphemeralPort(app);

            const replies = await fireTogether(
                Array.from({ length: 10 }, (_, index) =>
                    postPosPurchase(app, index % 2 === 0 ? ANA_KEY : BEA_KEY, purchaseBody(scarceTrip)),
                ),
            );

            expect(tallyStatuses(replies)).toEqual({ 201: 5, 409: 5 });
            expect(await tierCounters(dataSource, scarceTrip)).toEqual([{ code: 'GENERAL', reserved: 0, sold: 5 }]);
            expect(await countRows(dataSource, 'tickets')).toBe(5);
        });
    });
});
