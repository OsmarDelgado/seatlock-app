import { Logger } from '@nestjs/common';
import type { NestNodeApplication } from '@nestjs/platform-node';
import { SchedulerRegistry } from '@nestjs/schedule';
import type { DataSource } from 'typeorm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
    EXPIRY_JOB_NAME,
    EXPIRY_JOB_OPTIONS,
    ReservationExpiryJob,
} from '../../src/purchases/reservation-expiry.job.js';
import { PurchasesRepository } from '../../src/purchases/purchases.repository.js';
import { ReservationExpiryService } from '../../src/purchases/reservation-expiry.service.js';
import { assertInventoryInvariant } from '../helpers/assert-inventory-invariant.js';
import { createTestApp } from '../helpers/create-test-app.js';
import { createTestDataSource, truncateAllTables } from '../helpers/database.js';
import { insertTripWithTiers, minutesFromNow } from '../helpers/fixtures.js';
import { postPurchase, purchaseBody, tierCounters } from '../helpers/purchases.js';

const SHORT_INTERVAL_MS = 150;
const WAIT_LIMIT_MS = 1_500;

async function waitFor(condition: () => Promise<boolean>): Promise<void> {
    const deadline = Date.now() + WAIT_LIMIT_MS;
    while (!(await condition())) {
        if (Date.now() > deadline) {
            throw new Error('condition not met in time');
        }
        await new Promise((resolve) => setTimeout(resolve, 50));
    }
}

describe('ReservationExpiryJob wiring', () => {
    let dataSource: DataSource;
    let tripId: string;

    beforeAll(async () => {
        dataSource = await createTestDataSource();
    });

    beforeEach(async () => {
        await truncateAllTables(dataSource);
        tripId = await insertTripWithTiers(dataSource, {
            origin: 'Puebla',
            destination: 'Oaxaca',
            departureAt: minutesFromNow(240),
            tiers: [{ code: 'GENERAL', priceCents: 45000, capacity: 50 }],
        });
    });

    afterEach(async () => {
        vi.restoreAllMocks();
        await assertInventoryInvariant(dataSource);
    });

    afterAll(async () => {
        await dataSource.destroy();
    });

    async function holdAndMakeStale(app: NestNodeApplication): Promise<void> {
        const held = await postPurchase(app, purchaseBody(tripId, { payment: { token: 'tok_timeout' } }));
        expect(held.status).toBe(202);
        await dataSource.query(`UPDATE purchases SET expires_at = now() - interval '1 minute'`);
    }

    it('registers no timer when JOBS_ENABLED is false (the test default)', async () => {
        const app = await createTestApp();
        try {
            expect(app.get(SchedulerRegistry).getIntervals()).toEqual([]);
        } finally {
            await app.close();
        }
    });

    it('expires a stale purchase on its own when jobs are enabled, and stops on shutdown', async () => {
        const app = await createTestApp([], (builder) =>
            builder.overrideProvider(EXPIRY_JOB_OPTIONS).useValue({ enabled: true, intervalMs: SHORT_INTERVAL_MS }),
        );
        try {
            expect(app.get(SchedulerRegistry).getIntervals()).toEqual([EXPIRY_JOB_NAME]);
            await holdAndMakeStale(app);
            expect((await tierCounters(dataSource, tripId))[0].reserved).toBe(1);

            await waitFor(async () => (await tierCounters(dataSource, tripId))[0].reserved === 0);

            const rows: { status: string }[] = await dataSource.query(`SELECT status FROM purchases`);
            expect(rows.map((row) => row.status)).toEqual(['EXPIRED']);
        } finally {
            const registry = app.get(SchedulerRegistry);
            await app.close();
            expect(registry.getIntervals()).toEqual([]);
        }
    });

    it('keeps the app serving and expires later when a run fails', async () => {
        vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
        const app = await createTestApp([], (builder) =>
            builder.overrideProvider(EXPIRY_JOB_OPTIONS).useValue({ enabled: true, intervalMs: SHORT_INTERVAL_MS }),
        );
        try {
            const failing = vi
                .spyOn(app.get(ReservationExpiryService), 'expireStale')
                .mockRejectedValueOnce(new Error('connection lost'));
            await holdAndMakeStale(app);

            await waitFor(async () => (await tierCounters(dataSource, tripId))[0].reserved === 0);

            expect(failing.mock.calls.length).toBeGreaterThanOrEqual(2);
            expect(vi.mocked(Logger.prototype.error).mock.calls[0][0]).toMatchObject({
                event: 'reservation.expiry_failed',
            });
            expect(app.get(ReservationExpiryJob)).toBeDefined();
        } finally {
            await app.close();
        }
    });

    it('finalizes a charged purchase on its own, even past its expiry, while it expires a stale one', async () => {
        vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
        const app = await createTestApp([], (builder) =>
            builder.overrideProvider(EXPIRY_JOB_OPTIONS).useValue({ enabled: true, intervalMs: SHORT_INTERVAL_MS }),
        );
        try {
            vi.spyOn(app.get(PurchasesRepository), 'insertTicket').mockRejectedValueOnce(new Error('deadlock'));
            const charged = await postPurchase(app, purchaseBody(tripId));
            expect(charged.status).toBe(202);
            await holdAndMakeStale(app);
            await dataSource.query(`UPDATE purchases SET expires_at = now() - interval '1 minute'`);

            await waitFor(async () => (await tierCounters(dataSource, tripId))[0].reserved === 0);

            const rows: { status: string; payment_result: string }[] = await dataSource.query(
                `SELECT status, payment_result FROM purchases ORDER BY payment_result`,
            );
            expect(rows).toEqual([
                { status: 'CONFIRMED', payment_result: 'SUCCEEDED' },
                { status: 'EXPIRED', payment_result: 'UNKNOWN' },
            ]);
            expect((await tierCounters(dataSource, tripId))[0].sold).toBe(1);
        } finally {
            await app.close();
        }
    });
});
