import { randomUUID } from 'node:crypto';
import { Logger } from '@nestjs/common';
import type { NestNodeApplication } from '@nestjs/platform-node';
import { DataSource, type EntityManager } from 'typeorm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { CodeGenerator } from '../../src/common/crypto/code-generator.js';
import { MockPaymentGateway } from '../../src/payments/mock-payment.gateway.js';
import { PAYMENT_GATEWAY } from '../../src/payments/payment-gateway.port.js';
import { type NewPendingPurchase, PurchasesRepository } from '../../src/purchases/purchases.repository.js';
import { ReservationExpiryService } from '../../src/purchases/reservation-expiry.service.js';
import { assertInventoryInvariant } from '../helpers/assert-inventory-invariant.js';
import { fireTogether, listenOnEphemeralPort, type Reply, tallyStatuses } from '../helpers/concurrent-requests.js';
import { ControlledGateway } from '../helpers/controlled-gateway.js';
import { createTestApp } from '../helpers/create-test-app.js';
import { createTestDataSource, truncateAllTables } from '../helpers/database.js';
import { insertTripWithTiers, minutesFromNow } from '../helpers/fixtures.js';
import { countRows, postPurchase, purchaseBody, tierCounters } from '../helpers/purchases.js';

const RACERS = 12;
const FAST_FAIL_TIMEOUT_MS = 10_000;
const AN_HOUR_FROM_NOW_MS = 3_600_000;

interface PurchaseRow {
    status: string;
    payment_result: string | null;
    refund_required: boolean;
}

const isReplay = (reply: Reply) => reply.headers['idempotent-replayed'] === 'true';

describe('purchase races', () => {
    let app: NestNodeApplication;
    let dataSource: DataSource;
    let gateway: MockPaymentGateway;
    let tripId: string;
    let chargesBefore = 0;

    beforeAll(async () => {
        app = await createTestApp();
        await listenOnEphemeralPort(app);
        dataSource = await createTestDataSource();
        gateway = app.get<MockPaymentGateway>(PAYMENT_GATEWAY);
    });

    beforeEach(async () => {
        await truncateAllTables(dataSource);
        chargesBefore = gateway.chargeCount;
        tripId = await insertTripWithTiers(dataSource, {
            origin: 'Puebla',
            destination: 'Oaxaca',
            departureAt: minutesFromNow(240),
            tiers: [
                { code: 'GENERAL', priceCents: 45000, capacity: 40 },
                { code: 'PREFERRED', priceCents: 70000, capacity: 40 },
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

    /** The mock gateway lives as long as the app, so charges are counted from the start of each test. */
    const chargesMade = () => gateway.chargeCount - chargesBefore;

    describe('same Idempotency-Key, same body', () => {
        const cases = [
            { token: 'tok_success', status: 201, tickets: 1, sold: 1, reserved: 0 },
            { token: 'tok_declined', status: 402, tickets: 0, sold: 0, reserved: 0 },
            { token: 'tok_timeout', status: 202, tickets: 0, sold: 0, reserved: 1 },
        ];

        it.each(cases)(
            'charges once and answers every racer consistently ($token)',
            async ({ token, status, tickets, sold, reserved }) => {
                const key = randomUUID();
                const body = purchaseBody(tripId, { payment: { token } });
                const requests = Array.from({ length: RACERS }, () => postPurchase(app, body, key));

                const replies = await fireTogether(requests);

                // Exactly one request owns the purchase; the others replay it or are told it is still in use.
                const winners = replies.filter((reply) => reply.status === status && !isReplay(reply));
                expect(winners).toHaveLength(1);
                for (const reply of replies) {
                    if (reply.status === 409) {
                        expect(reply.body).toMatchObject({ code: 'IDEMPOTENCY_KEY_IN_USE' });
                        expect(reply.headers['retry-after']).toBe('1');
                    } else {
                        expect(reply.status).toBe(status);
                    }
                }
                expect(replies.filter(isReplay).every((reply) => reply.status === status)).toBe(true);
                expect(chargesMade()).toBe(1);
                expect(await countRows(dataSource, 'purchases')).toBe(1);
                expect(await countRows(dataSource, 'tickets')).toBe(tickets);
                expect(await tierCounters(dataSource, tripId)).toEqual([
                    { code: 'GENERAL', reserved, sold },
                    { code: 'PREFERRED', reserved: 0, sold: 0 },
                ]);

                // Once the dust settles the key simply replays the stored outcome.
                const [replay] = await fireTogether([postPurchase(app, body, key)]);
                expect(replay.status).toBe(status);
                expect(isReplay(replay)).toBe(true);
                expect(chargesMade()).toBe(1);
            },
            FAST_FAIL_TIMEOUT_MS,
        );
    });

    it(
        'lets one request win when the same key arrives with different bodies, and charges once',
        async () => {
            const key = randomUUID();
            const requests = Array.from({ length: 8 }, (_, index) =>
                postPurchase(app, purchaseBody(tripId, { items: [{ tierCode: 'GENERAL', quantity: index + 1 }] }), key),
            );

            const replies = await fireTogether(requests);

            const tally = tallyStatuses(replies);
            expect(tally[201]).toBe(1);
            for (const reply of replies.filter((candidate) => candidate.status !== 201)) {
                expect([409, 422]).toContain(reply.status);
                expect(reply.body).toMatchObject({
                    code: reply.status === 422 ? 'IDEMPOTENCY_KEY_REUSED' : 'IDEMPOTENCY_KEY_IN_USE',
                });
            }
            expect(Object.keys(tally).every((status) => ['201', '409', '422'].includes(status))).toBe(true);
            expect(chargesMade()).toBe(1);
            expect(await countRows(dataSource, 'purchases')).toBe(1);
        },
        FAST_FAIL_TIMEOUT_MS,
    );

    describe('folio collisions between concurrent purchases', () => {
        const SHARED_FOLIO = 'SLK-AAAA-BBBB-CCCC';

        /** An app whose generator always hands out the shared folio, so no purchase can find a free one. */
        async function appWithoutFreeFolios() {
            const real = new CodeGenerator();
            const state = { folioDraws: 0 };
            const forced = await createTestApp([], (builder) =>
                builder.overrideProvider(CodeGenerator).useValue({
                    generateFolio: () => {
                        state.folioDraws += 1;
                        return SHARED_FOLIO;
                    },
                    generateTicketCode: () => real.generateTicketCode(),
                }),
            );
            await listenOnEphemeralPort(forced);
            return { forced, state };
        }

        /**
         * An app where the FIRST insert of every request uses the shared folio (later attempts keep the folio the
         * generator drew, which is random). Keying on the request instead of counting draws makes the collision
         * independent of how the concurrent requests interleave.
         */
        async function appWhereEveryFirstFolioCollides() {
            const seenKeys = new Set<string>();
            const state = { inserts: 0 };
            class CollidingPurchasesRepository extends PurchasesRepository {
                override insertPending(manager: EntityManager, purchase: NewPendingPurchase) {
                    state.inserts += 1;
                    const firstAttempt = !seenKeys.has(purchase.idempotencyKey);
                    seenKeys.add(purchase.idempotencyKey);
                    return super.insertPending(manager, firstAttempt ? { ...purchase, folio: SHARED_FOLIO } : purchase);
                }
            }
            const forced = await createTestApp([], (builder) =>
                builder.overrideProvider(PurchasesRepository).useFactory({
                    factory: (source: DataSource) => new CollidingPurchasesRepository(source),
                    inject: [DataSource],
                }),
            );
            await listenOnEphemeralPort(forced);
            return { forced, state };
        }

        it(
            'retries on the savepoint until every purchase has its own folio',
            async () => {
                const buyers = 8;
                const warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
                const { forced, state } = await appWhereEveryFirstFolioCollides();
                try {
                    const requests = Array.from({ length: buyers }, () =>
                        postPurchase(forced, purchaseBody(tripId), randomUUID()),
                    );

                    const replies = await fireTogether(requests);

                    expect(tallyStatuses(replies)).toEqual({ 201: buyers });
                    const folios = replies.map((reply) => reply.body.folio as string);
                    expect(new Set(folios).size).toBe(buyers);
                    expect(folios).toContain(SHARED_FOLIO);
                    // The collision path really ran: every request but the winner inserted a second time.
                    expect(state.inserts).toBe(2 * buyers - 1);
                    const collisions = warn.mock.calls.filter(
                        ([entry]) => (entry as Record<string, unknown>).event === 'purchase.folio_collision',
                    );
                    expect(collisions).toHaveLength(buyers - 1);
                    expect(await tierCounters(dataSource, tripId)).toEqual([
                        { code: 'GENERAL', reserved: 0, sold: buyers },
                        { code: 'PREFERRED', reserved: 0, sold: 0 },
                    ]);
                } finally {
                    await forced.close();
                }
            },
            FAST_FAIL_TIMEOUT_MS,
        );

        it(
            'answers 500 INTERNAL_ERROR without leaking details when no free folio can be found',
            async () => {
                const buyers = 5;
                vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
                const { forced, state } = await appWithoutFreeFolios();
                try {
                    const requests = Array.from({ length: buyers }, () =>
                        postPurchase(forced, purchaseBody(tripId), randomUUID()),
                    );

                    const replies = await fireTogether(requests);

                    // One purchase takes the folio; the rest run out of attempts (3 each).
                    expect(tallyStatuses(replies)).toEqual({ 201: 1, 500: buyers - 1 });
                    for (const reply of replies.filter((candidate) => candidate.status === 500)) {
                        expect(reply.body).toMatchObject({ status: 500, code: 'INTERNAL_ERROR' });
                        expect(reply.body.requestId).toEqual(expect.any(String));
                        const serialized = JSON.stringify(reply.body);
                        expect(serialized).not.toMatch(/purchases_folio_key|SLK-|duplicate key|INSERT|SELECT|stack/i);
                    }
                    expect(state.folioDraws).toBe(1 + (buyers - 1) * 3);
                    // The failed requests rolled back completely: one purchase, one seat sold, none held.
                    expect(await countRows(dataSource, 'purchases')).toBe(1);
                    expect(await countRows(dataSource, 'purchase_items')).toBe(1);
                    expect(await tierCounters(dataSource, tripId)).toEqual([
                        { code: 'GENERAL', reserved: 0, sold: 1 },
                        { code: 'PREFERRED', reserved: 0, sold: 0 },
                    ]);
                } finally {
                    await forced.close();
                }
            },
            FAST_FAIL_TIMEOUT_MS,
        );
    });

    describe('expiry racing the confirmation of in-flight charges', () => {
        const inFlight = 6;

        async function purchasesInFlight() {
            vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
            const held = new ControlledGateway();
            const blocking = await createTestApp([], (builder) =>
                builder.overrideProvider(PAYMENT_GATEWAY).useValue(held),
            );
            await listenOnEphemeralPort(blocking);
            const requests = Array.from({ length: inFlight }, () =>
                postPurchase(blocking, purchaseBody(tripId), randomUUID()),
            );
            const replies = fireTogether(requests);
            await held.whenCharged(inFlight);
            return { held, blocking, replies, expiry: blocking.get(ReservationExpiryService) };
        }

        async function rows(): Promise<PurchaseRow[]> {
            return dataSource.query(`SELECT status, payment_result, refund_required FROM purchases`);
        }

        it(
            'answers 409 PURCHASE_EXPIRED and flags a refund when the expiry wins every race',
            async () => {
                const { held, blocking, replies, expiry } = await purchasesInFlight();
                try {
                    expect(await expiry.expireStale(new Date(Date.now() + AN_HOUR_FROM_NOW_MS))).toBe(inFlight);
                    held.open();

                    const settled = await replies;

                    expect(tallyStatuses(settled)).toEqual({ 409: inFlight });
                    for (const reply of settled) {
                        expect(reply.body).toMatchObject({ code: 'PURCHASE_EXPIRED' });
                    }
                    expect(await rows()).toEqual(
                        Array.from({ length: inFlight }, () => ({
                            status: 'EXPIRED',
                            payment_result: 'SUCCEEDED',
                            refund_required: true,
                        })),
                    );
                    expect(await tierCounters(dataSource, tripId)).toEqual([
                        { code: 'GENERAL', reserved: 0, sold: 0 },
                        { code: 'PREFERRED', reserved: 0, sold: 0 },
                    ]);
                } finally {
                    held.open();
                    await blocking.close();
                }
            },
            FAST_FAIL_TIMEOUT_MS,
        );

        it(
            'ends every purchase consistently when the expiry runs while the charges complete',
            async () => {
                const { held, blocking, replies, expiry } = await purchasesInFlight();
                try {
                    held.open();
                    const [settled] = await Promise.all([
                        replies,
                        expiry.expireStale(new Date(Date.now() + AN_HOUR_FROM_NOW_MS)),
                    ]);

                    const confirmed = settled.filter((reply) => reply.status === 201).length;
                    const expired = settled.filter((reply) => reply.status === 409);
                    expect(confirmed + expired.length).toBe(inFlight);
                    for (const reply of expired) {
                        expect(reply.body).toMatchObject({ code: 'PURCHASE_EXPIRED' });
                    }
                    const stored = await rows();
                    expect(stored.filter((row) => row.status === 'CONFIRMED')).toHaveLength(confirmed);
                    expect(stored.filter((row) => row.status === 'EXPIRED')).toHaveLength(expired.length);
                    // A confirmation the expiry beat is the only case that needs a refund, and it is always flagged.
                    expect(stored.filter((row) => row.refund_required)).toHaveLength(expired.length);
                    expect(await tierCounters(dataSource, tripId)).toEqual([
                        { code: 'GENERAL', reserved: 0, sold: confirmed },
                        { code: 'PREFERRED', reserved: 0, sold: 0 },
                    ]);
                    expect(await countRows(dataSource, 'tickets')).toBe(confirmed);
                } finally {
                    held.open();
                    await blocking.close();
                }
            },
            FAST_FAIL_TIMEOUT_MS,
        );
    });
});
