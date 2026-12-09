import { Logger } from '@nestjs/common';
import type { NestNodeApplication } from '@nestjs/platform-node';
import type { DataSource } from 'typeorm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { PAYMENT_GATEWAY } from '../../src/payments/payment-gateway.port.js';
import { ReservationExpiryService } from '../../src/purchases/reservation-expiry.service.js';
import { assertInventoryInvariant } from '../helpers/assert-inventory-invariant.js';
import { ControlledGateway } from '../helpers/controlled-gateway.js';
import { createTestApp } from '../helpers/create-test-app.js';
import { createTestDataSource, truncateAllTables } from '../helpers/database.js';
import { insertTripWithTiers, minutesFromNow } from '../helpers/fixtures.js';
import { postLookup, postPurchase, purchaseBody, tierCounters } from '../helpers/purchases.js';

const BUYER_EMAIL = 'maria@example.com';

interface IdRow {
    id: string;
}

interface StatusRow {
    folio: string;
    status: string;
    payment_result: string | null;
    refund_required: boolean;
}

describe('ReservationExpiryService.expireStale', () => {
    let app: NestNodeApplication;
    let dataSource: DataSource;
    let expiry: ReservationExpiryService;
    let tripId: string;

    beforeAll(async () => {
        app = await createTestApp();
        dataSource = await createTestDataSource();
        expiry = app.get(ReservationExpiryService);
    });

    beforeEach(async () => {
        await truncateAllTables(dataSource);
        tripId = await insertTripWithTiers(dataSource, {
            origin: 'Puebla',
            destination: 'Oaxaca',
            departureAt: minutesFromNow(240),
            tiers: [
                { code: 'GENERAL', priceCents: 45000, capacity: 300 },
                { code: 'PREFERRED', priceCents: 70000, capacity: 300 },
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

    /**
     * Inserts `count` PENDING_PAYMENT purchases of one seat each in the tier and reserves their seats, the way
     * the purchase flow leaves them. Returns their ids.
     */
    async function insertPending(count: number, tierCode: string, expiresAt: Date, paymentResult?: string) {
        const ids: IdRow[] = await dataSource.query(
            `
            INSERT INTO purchases (folio, trip_id, channel, buyer_email, status, total_cents, currency,
                                   idempotency_scope, idempotency_key, request_hash, payment_result, expires_at)
            SELECT 'SLK-' || substr(h, 1, 4) || '-' || substr(h, 5, 4) || '-' || substr(h, 9, 4),
                   $1, 'WEB', 'fixture@example.com', 'PENDING_PAYMENT', 100, 'MXN', 'web', gen_random_uuid()::text,
                   repeat('c', 64), $4::payment_result, $3
            FROM (SELECT upper(replace(gen_random_uuid()::text, '-', '')) AS h FROM generate_series(1, $2)) AS ids
            RETURNING id
            `,
            [tripId, count, expiresAt, paymentResult ?? null],
        );
        await dataSource.query(
            `
            INSERT INTO purchase_items (purchase_id, tier_id, quantity, unit_price_cents, subtotal_cents)
            SELECT p.id, t.id, 1, 100, 100
            FROM purchases p JOIN ticket_tiers t ON t.trip_id = p.trip_id AND t.code = $2
            WHERE p.id = ANY($1::uuid[])
            `,
            [ids.map((row) => row.id), tierCode],
        );
        await dataSource.query(
            `UPDATE ticket_tiers SET reserved_count = reserved_count + $2 WHERE trip_id = $1 AND code = $3`,
            [tripId, count, tierCode],
        );
        return ids.map((row) => row.id);
    }

    async function statuses(): Promise<StatusRow[]> {
        return dataSource.query(
            `SELECT folio, status, payment_result, refund_required FROM purchases ORDER BY created_at, folio`,
        );
    }

    const staleAt = () => minutesFromNow(-1);

    it('expires only the stale pending purchases and releases their seats', async () => {
        await insertPending(2, 'GENERAL', staleAt());
        await insertPending(1, 'PREFERRED', staleAt());
        const [freshId] = await insertPending(3, 'GENERAL', minutesFromNow(5));
        const confirmed = await postPurchase(app, purchaseBody(tripId));
        const failed = await postPurchase(app, purchaseBody(tripId, { payment: { token: 'tok_declined' } }));

        const expired = await expiry.expireStale(new Date());

        expect(expired).toBe(3);
        const rows = await statuses();
        expect(rows.filter((row) => row.status === 'EXPIRED')).toHaveLength(3);
        expect(rows.find((row) => row.folio === (confirmed.body as { folio: string }).folio)?.status).toBe('CONFIRMED');
        expect(rows.find((row) => row.folio === (failed.body as { folio: string }).folio)?.status).toBe(
            'PAYMENT_FAILED',
        );
        const fresh: StatusRow[] = await dataSource.query(`SELECT status FROM purchases WHERE id = $1`, [freshId]);
        expect(fresh[0].status).toBe('PENDING_PAYMENT');
        expect(await tierCounters(dataSource, tripId)).toEqual([
            { code: 'GENERAL', reserved: 3, sold: 1 },
            { code: 'PREFERRED', reserved: 0, sold: 0 },
        ]);
    });

    it('leaves a declined (PAYMENT_FAILED) purchase untouched', async () => {
        const declined = await postPurchase(app, purchaseBody(tripId, { payment: { token: 'tok_declined' } }));
        expect(declined.status).toBe(402);

        const expired = await expiry.expireStale(new Date(Date.now() + 3_600_000));

        expect(expired).toBe(0);
        expect((await statuses()).map((row) => row.status)).toEqual(['PAYMENT_FAILED']);
    });

    it('does nothing the second time it runs', async () => {
        await insertPending(2, 'GENERAL', staleAt());

        expect(await expiry.expireStale(new Date())).toBe(2);
        expect(await expiry.expireStale(new Date())).toBe(0);
        expect(await tierCounters(dataSource, tripId)).toEqual([
            { code: 'GENERAL', reserved: 0, sold: 0 },
            { code: 'PREFERRED', reserved: 0, sold: 0 },
        ]);
    });

    it('releases an unknown-outcome (202) purchase once it expires, and a lookup then reports EXPIRED', async () => {
        const held = await postPurchase(app, purchaseBody(tripId, { payment: { token: 'tok_timeout' } }));
        const { folio } = held.body as { folio: string };
        expect(held.status).toBe(202);
        expect(await expiry.expireStale(new Date())).toBe(0);
        expect((await tierCounters(dataSource, tripId))[0].reserved).toBe(1);

        const expired = await expiry.expireStale(new Date(Date.now() + 3_600_000));

        expect(expired).toBe(1);
        expect((await tierCounters(dataSource, tripId))[0].reserved).toBe(0);
        const lookup = await postLookup(app, { folio, email: BUYER_EMAIL });
        expect(lookup.status).toBe(200);
        expect(lookup.body).toMatchObject({ folio, status: 'EXPIRED' });
    });

    it('expires a purchase that never recorded a payment result as well', async () => {
        await insertPending(1, 'GENERAL', staleAt());
        await insertPending(1, 'PREFERRED', staleAt(), 'UNKNOWN');

        expect(await expiry.expireStale(new Date())).toBe(2);
    });

    it('never releases a seat twice when two runs overlap', async () => {
        await insertPending(40, 'GENERAL', staleAt());
        await insertPending(40, 'PREFERRED', staleAt());

        const [first, second] = await Promise.all([expiry.expireStale(new Date()), expiry.expireStale(new Date())]);

        expect(first + second).toBe(80);
        expect(await tierCounters(dataSource, tripId)).toEqual([
            { code: 'GENERAL', reserved: 0, sold: 0 },
            { code: 'PREFERRED', reserved: 0, sold: 0 },
        ]);
        const expired: { total: number }[] = await dataSource.query(
            `SELECT count(*)::int AS total FROM purchases WHERE status = 'EXPIRED'`,
        );
        expect(expired[0].total).toBe(80);
    });

    it('expires at most 100 purchases per run', async () => {
        await insertPending(60, 'GENERAL', staleAt());
        await insertPending(45, 'PREFERRED', staleAt());

        expect(await expiry.expireStale(new Date())).toBe(100);
        expect(await expiry.expireStale(new Date())).toBe(5);
        expect(await expiry.expireStale(new Date())).toBe(0);
    });

    it('logs one event per expired purchase and one for the batch, without the buyer email', async () => {
        const log = vi.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
        await insertPending(2, 'GENERAL', staleAt());

        await expiry.expireStale(new Date());

        const events = log.mock.calls.map(([entry]) => entry as Record<string, unknown>);
        expect(events.filter((entry) => entry.event === 'reservation.expired')).toHaveLength(2);
        expect(events.find((entry) => entry.event === 'reservation.expired_batch')).toMatchObject({ count: 2 });
        expect(JSON.stringify(events)).not.toContain('@');
    });

    describe('expiry while the charge is in flight', () => {
        async function inFlight(result: 'SUCCEEDED' | 'DECLINED') {
            const gateway = new ControlledGateway(result);
            const blocking = await createTestApp([], (builder) =>
                builder.overrideProvider(PAYMENT_GATEWAY).useValue(gateway),
            );
            const response = new Promise<{ status: number; body: unknown }>((resolve, reject) => {
                postPurchase(blocking, purchaseBody(tripId)).end((error, res) => {
                    if (error) {
                        reject(error instanceof Error ? error : new Error('request failed'));
                    } else {
                        resolve(res);
                    }
                });
            });
            await gateway.started;
            return { gateway, blocking, response };
        }

        it('answers 409 and keeps refund_required when the charge succeeds after the expiry', async () => {
            const warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
            const { gateway, blocking, response } = await inFlight('SUCCEEDED');
            try {
                expect(await expiry.expireStale(new Date(Date.now() + 3_600_000))).toBe(1);
                gateway.open();

                const settled = await response;

                expect(settled.status).toBe(409);
                expect(settled.body).toMatchObject({ code: 'PURCHASE_EXPIRED' });
                const [row] = await statuses();
                expect(row).toMatchObject({ status: 'EXPIRED', payment_result: 'SUCCEEDED', refund_required: true });
                expect(warn.mock.calls.map(([entry]) => (entry as Record<string, unknown>).event)).toContain(
                    'purchase.refund_required',
                );
                expect(await tierCounters(dataSource, tripId)).toEqual([
                    { code: 'GENERAL', reserved: 0, sold: 0 },
                    { code: 'PREFERRED', reserved: 0, sold: 0 },
                ]);
            } finally {
                gateway.open();
                await blocking.close();
            }
        });

        it('answers 402 with the EXPIRED status when the charge is declined after the expiry', async () => {
            const { gateway, blocking, response } = await inFlight('DECLINED');
            try {
                expect(await expiry.expireStale(new Date(Date.now() + 3_600_000))).toBe(1);
                gateway.open();

                const settled = await response;

                expect(settled.status).toBe(402);
                expect(settled.body).toMatchObject({ code: 'PAYMENT_DECLINED', purchaseStatus: 'EXPIRED' });
                expect(await tierCounters(dataSource, tripId)).toEqual([
                    { code: 'GENERAL', reserved: 0, sold: 0 },
                    { code: 'PREFERRED', reserved: 0, sold: 0 },
                ]);
            } finally {
                gateway.open();
                await blocking.close();
            }
        });
    });
});
