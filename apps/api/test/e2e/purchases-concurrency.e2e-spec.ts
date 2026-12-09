import { randomUUID } from 'node:crypto';
import type { NestNodeApplication } from '@nestjs/platform-node';
import type { DataSource } from 'typeorm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { MockPaymentGateway } from '../../src/payments/mock-payment.gateway.js';
import { PAYMENT_GATEWAY } from '../../src/payments/payment-gateway.port.js';
import { ReservationExpiryService } from '../../src/purchases/reservation-expiry.service.js';
import { assertInventoryInvariant } from '../helpers/assert-inventory-invariant.js';
import { fireTogether, listenOnEphemeralPort, tallyStatuses } from '../helpers/concurrent-requests.js';
import { ControlledGateway } from '../helpers/controlled-gateway.js';
import { createTestApp } from '../helpers/create-test-app.js';
import { createTestDataSource, truncateAllTables } from '../helpers/database.js';
import { insertTripWithTiers, minutesFromNow } from '../helpers/fixtures.js';
import { countRows, postPurchase, purchaseBody, tierCounters } from '../helpers/purchases.js';

/** A deadlock would hang the requests; a short limit turns that into a fast failure. */
const FAST_FAIL_TIMEOUT_MS = 10_000;

interface TicketPayload {
    code: string;
    tierCode: string;
}

function ticketsOf(body: Record<string, unknown>): TicketPayload[] {
    return body.tickets as TicketPayload[];
}

describe('concurrent purchases', () => {
    let app: NestNodeApplication;
    let dataSource: DataSource;
    let gateway: MockPaymentGateway;
    let expiry: ReservationExpiryService;
    let chargesBefore = 0;

    /** The mock gateway lives as long as the app, so charges are counted from the start of each test. */
    const chargesMade = () => gateway.chargeCount - chargesBefore;

    beforeAll(async () => {
        app = await createTestApp();
        await listenOnEphemeralPort(app);
        dataSource = await createTestDataSource();
        gateway = app.get<MockPaymentGateway>(PAYMENT_GATEWAY);
        expiry = app.get(ReservationExpiryService);
    });

    beforeEach(async () => {
        await truncateAllTables(dataSource);
        chargesBefore = gateway.chargeCount;
    });

    afterEach(async () => {
        await assertInventoryInvariant(dataSource);
    });

    afterAll(async () => {
        await dataSource.destroy();
        await app.close();
    });

    async function tripWith(tiers: { code: string; capacity: number }[]): Promise<string> {
        return insertTripWithTiers(dataSource, {
            origin: 'Puebla',
            destination: 'Oaxaca',
            departureAt: minutesFromNow(240),
            tiers: tiers.map((tier) => ({ ...tier, priceCents: 45000 })),
        });
    }

    it(
        'really runs 20 purchases at once: all of them reach the payment provider before any is answered',
        async () => {
            const tripId = await tripWith([{ code: 'GENERAL', capacity: 20 }]);
            const held = new ControlledGateway();
            const holding = await createTestApp([], (builder) =>
                builder.overrideProvider(PAYMENT_GATEWAY).useValue(held),
            );
            await listenOnEphemeralPort(holding);
            try {
                const requests = Array.from({ length: 20 }, () =>
                    postPurchase(holding, purchaseBody(tripId), randomUUID()),
                );
                const replies = fireTogether(requests);

                // Only possible when the HTTP client and the connection pool let 20 requests be in flight together.
                await held.whenCharged(20);
                held.open();

                expect(tallyStatuses(await replies)).toEqual({ 201: 20 });
            } finally {
                held.open();
                await holding.close();
            }
        },
        FAST_FAIL_TIMEOUT_MS,
    );

    it('sells exactly the capacity when 20 buyers want the last 10 seats', async () => {
        const tripId = await tripWith([{ code: 'GENERAL', capacity: 10 }]);
        const requests = Array.from({ length: 20 }, () => postPurchase(app, purchaseBody(tripId), randomUUID()));

        const replies = await fireTogether(requests);

        expect(tallyStatuses(replies)).toEqual({ 201: 10, 409: 10 });
        for (const reply of replies.filter((candidate) => candidate.status === 409)) {
            expect(reply.body).toMatchObject({ code: 'INSUFFICIENT_CAPACITY' });
        }
        expect(await tierCounters(dataSource, tripId)).toEqual([{ code: 'GENERAL', reserved: 0, sold: 10 }]);
        expect(await countRows(dataSource, 'purchases')).toBe(10);
        expect(await countRows(dataSource, 'tickets')).toBe(10);
        // Rejected requests never reach the payment provider.
        expect(chargesMade()).toBe(10);
        const codes = replies.flatMap((reply) => (reply.status === 201 ? ticketsOf(reply.body) : []));
        expect(new Set(codes.map((ticket) => ticket.code)).size).toBe(10);
    });

    it('never oversells when buyers ask for different quantities', async () => {
        const capacity = 10;
        const tripId = await tripWith([{ code: 'GENERAL', capacity }]);
        const quantities = Array.from({ length: 12 }, (_, index) => (index % 3) + 1);
        const requests = quantities.map((quantity) =>
            postPurchase(app, purchaseBody(tripId, { items: [{ tierCode: 'GENERAL', quantity }] }), randomUUID()),
        );

        const replies = await fireTogether(requests);

        const confirmed = replies.map((reply, index) => ({ reply, quantity: quantities[index] }));
        let soldByResponses = 0;
        for (const { reply, quantity } of confirmed) {
            if (reply.status === 201) {
                expect(ticketsOf(reply.body)).toHaveLength(quantity);
                soldByResponses += quantity;
            } else {
                expect(reply.status).toBe(409);
                expect(reply.body).toMatchObject({ code: 'INSUFFICIENT_CAPACITY' });
            }
        }
        const [counters] = await tierCounters(dataSource, tripId);
        expect(counters.sold).toBe(soldByResponses);
        expect(counters.sold).toBeLessThanOrEqual(capacity);
        expect(counters.reserved).toBe(0);
        expect(await countRows(dataSource, 'tickets')).toBe(soldByResponses);
        expect(chargesMade()).toBe(replies.filter((reply) => reply.status === 201).length);
    });

    it(
        'completes crossed multi-tier purchases without a deadlock',
        async () => {
            const tripId = await tripWith([
                { code: 'GENERAL', capacity: 15 },
                { code: 'PREFERRED', capacity: 10 },
            ]);
            const generalFirst = [
                { tierCode: 'GENERAL', quantity: 1 },
                { tierCode: 'PREFERRED', quantity: 1 },
            ];
            const preferredFirst = [...generalFirst].reverse();
            const requests = Array.from({ length: 24 }, (_, index) =>
                postPurchase(
                    app,
                    purchaseBody(tripId, { items: index % 2 === 0 ? generalFirst : preferredFirst }),
                    randomUUID(),
                ),
            );

            const replies = await fireTogether(requests);

            // PREFERRED is the scarce tier: exactly 10 purchases fit, the other 14 are rejected.
            expect(tallyStatuses(replies)).toEqual({ 201: 10, 409: 14 });
            expect(await tierCounters(dataSource, tripId)).toEqual([
                { code: 'GENERAL', reserved: 0, sold: 10 },
                { code: 'PREFERRED', reserved: 0, sold: 10 },
            ]);
            expect(await countRows(dataSource, 'tickets')).toBe(20);
            expect(chargesMade()).toBe(10);
        },
        FAST_FAIL_TIMEOUT_MS,
    );

    it(
        'keeps the counters exact when successes, declines and unknown outcomes race',
        async () => {
            const tripId = await tripWith([{ code: 'GENERAL', capacity: 12 }]);
            const tokens = ['tok_success', 'tok_declined', 'tok_timeout'];
            const requests = Array.from({ length: 18 }, (_, index) =>
                postPurchase(
                    app,
                    purchaseBody(tripId, { payment: { token: tokens[index % tokens.length] } }),
                    randomUUID(),
                ),
            );

            const replies = await fireTogether(requests);

            const allowedByToken: Record<string, number[]> = {
                tok_success: [201, 409],
                tok_declined: [402, 409],
                tok_timeout: [202, 409],
            };
            replies.forEach((reply, index) => {
                expect(allowedByToken[tokens[index % tokens.length]]).toContain(reply.status);
            });
            const tally = tallyStatuses(replies);
            const confirmed = tally[201] ?? 0;
            const held = tally[202] ?? 0;
            const declined = tally[402] ?? 0;
            expect(await tierCounters(dataSource, tripId)).toEqual([
                { code: 'GENERAL', reserved: held, sold: confirmed },
            ]);
            const failed: { total: number }[] = await dataSource.query(
                `SELECT count(*)::int AS total FROM purchases WHERE status = 'PAYMENT_FAILED'`,
            );
            expect(failed[0].total).toBe(declined);
            expect(chargesMade()).toBe(confirmed + held + declined);

            // The unknown-outcome reservations are released once they expire; confirmed sales stay.
            expect(await expiry.expireStale(new Date(Date.now() + 3_600_000))).toBe(held);
            expect(await tierCounters(dataSource, tripId)).toEqual([{ code: 'GENERAL', reserved: 0, sold: confirmed }]);
        },
        FAST_FAIL_TIMEOUT_MS,
    );
});
