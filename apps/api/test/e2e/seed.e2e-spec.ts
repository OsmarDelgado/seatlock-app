import { createHash } from 'node:crypto';
import type { DataSource } from 'typeorm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { seedDevelopmentData } from '../../src/database/seeds/development.seed.js';
import { assertInventoryInvariant } from '../helpers/assert-inventory-invariant.js';
import { createTestDataSource } from '../helpers/database.js';

const POS_API_KEY = 'test-pos-key-0123456789';

interface TableCountsRow {
    trips: number;
    tiers: number;
    cashiers: number;
}

interface CountRow {
    count: number;
}

interface CashierRow {
    api_key_hash: string;
    active: boolean;
}

describe('development seed', () => {
    let dataSource: DataSource;

    async function countRows(): Promise<TableCountsRow> {
        const rows: TableCountsRow[] = await dataSource.query(`
            SELECT (SELECT count(*) FROM trips)::int AS trips,
                   (SELECT count(*) FROM ticket_tiers)::int AS tiers,
                   (SELECT count(*) FROM cashiers)::int AS cashiers
        `);
        return rows[0];
    }

    async function countWhere(sql: string): Promise<number> {
        const rows: CountRow[] = await dataSource.query(sql);
        return rows[0].count;
    }

    beforeAll(async () => {
        dataSource = await createTestDataSource();
        await seedDevelopmentData(dataSource, { posApiKey: POS_API_KEY });
    });

    afterAll(async () => {
        await dataSource.destroy();
    });

    it('is idempotent: a second run leaves the same rows', async () => {
        const first = await countRows();

        await seedDevelopmentData(dataSource, { posApiKey: POS_API_KEY });

        expect(await countRows()).toEqual(first);
        expect(first.cashiers).toBe(1);
        expect(first.trips).toBeGreaterThanOrEqual(6);
        expect(first.tiers).toBe(first.trips * 2);
    });

    it('covers three routes, each trip with GENERAL and PREFERRED tiers', async () => {
        expect(await countWhere('SELECT count(DISTINCT (origin, destination))::int AS count FROM trips')).toBe(3);
        expect(
            await countWhere(`
                SELECT count(*)::int AS count FROM trips t
                WHERE NOT EXISTS (SELECT 1 FROM ticket_tiers g WHERE g.trip_id = t.id AND g.code = 'GENERAL')
                   OR NOT EXISTS (SELECT 1 FROM ticket_tiers p WHERE p.trip_id = t.id AND p.code = 'PREFERRED')
            `),
        ).toBe(0);
    });

    it('includes a sold-out candidate tier with capacity 2 on an open trip', async () => {
        expect(
            await countWhere(`
                SELECT count(*)::int AS count FROM ticket_tiers tt JOIN trips t ON t.id = tt.trip_id
                WHERE tt.capacity = 2 AND t.status = 'SCHEDULED' AND t.departure_at > now() + interval '1 hour'
            `),
        ).toBeGreaterThanOrEqual(1);
    });

    it('includes a scheduled trip departing inside the 30-minute sales cutoff', async () => {
        expect(
            await countWhere(`
                SELECT count(*)::int AS count FROM trips
                WHERE status = 'SCHEDULED' AND departure_at > now() AND departure_at < now() + interval '30 minutes'
            `),
        ).toBe(1);
    });

    it('includes a cancelled future trip', async () => {
        expect(
            await countWhere(
                `SELECT count(*)::int AS count FROM trips WHERE status = 'CANCELLED' AND departure_at > now()`,
            ),
        ).toBe(1);
    });

    it('creates an active cashier whose key hash is the SHA-256 of the configured key', async () => {
        const rows: CashierRow[] = await dataSource.query('SELECT api_key_hash, active FROM cashiers');

        expect(rows).toEqual([{ api_key_hash: createHash('sha256').update(POS_API_KEY).digest('hex'), active: true }]);
    });

    it('keeps the inventory invariant', async () => {
        await assertInventoryInvariant(dataSource);
    });
});
