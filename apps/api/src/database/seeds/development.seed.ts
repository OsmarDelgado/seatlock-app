import { createHash } from 'node:crypto';
import type { DataSource, EntityManager } from 'typeorm';
import type { EnvironmentVariables } from '../../config/env.validation.js';
import { SEED_CASHIER_ID, SEED_CASHIER_NAME, SEED_TRIPS, type SeedTrip } from './development-data.js';

export interface SeedOptions {
    /** Plaintext POS key of the development cashier; only its SHA-256 hex digest is stored. */
    posApiKey: string;
}

export interface SeedSummary {
    tripsInserted: number;
    tiersInserted: number;
    cashiersInserted: number;
}

interface IdRow {
    id: string;
}

/** The seed needs the POS key; the API does not, so the check lives here instead of in env validation. */
export function resolveSeedOptions(env: Pick<EnvironmentVariables, 'SEED_POS_API_KEY'>): SeedOptions {
    if (env.SEED_POS_API_KEY === undefined) {
        throw new Error('SEED_POS_API_KEY is required to run the seed');
    }
    return { posApiKey: env.SEED_POS_API_KEY };
}

async function insertTrip(manager: EntityManager, trip: SeedTrip): Promise<number> {
    const rows: IdRow[] = await manager.query(
        `INSERT INTO trips (id, origin, destination, departure_at, status)
         VALUES ($1, $2, $3,
                 CASE WHEN $4 = 'now' THEN now() ELSE date_trunc('day', now()) END + $5::interval,
                 $6::trip_status)
         ON CONFLICT DO NOTHING
         RETURNING id`,
        [trip.id, trip.origin, trip.destination, trip.anchor, trip.departureOffset, trip.status],
    );
    return rows.length;
}

async function insertTiers(manager: EntityManager, trip: SeedTrip): Promise<number> {
    let inserted = 0;
    for (const tier of trip.tiers) {
        const rows: IdRow[] = await manager.query(
            `INSERT INTO ticket_tiers (id, trip_id, code, name, price_cents, capacity)
             VALUES ($1, $2, $3, $4, $5, $6)
             ON CONFLICT DO NOTHING
             RETURNING id`,
            [tier.id, trip.id, tier.code, tier.name, tier.priceCents, tier.capacity],
        );
        inserted += rows.length;
    }
    return inserted;
}

async function insertCashier(manager: EntityManager, posApiKey: string): Promise<number> {
    const apiKeyHash = createHash('sha256').update(posApiKey).digest('hex');
    const rows: IdRow[] = await manager.query(
        `INSERT INTO cashiers (id, name, api_key_hash) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING RETURNING id`,
        [SEED_CASHIER_ID, SEED_CASHIER_NAME, apiKeyHash],
    );
    return rows.length;
}

/**
 * Inserts the development catalogue and cashier. Safe to run any number of times: rows that already exist
 * are left untouched (ON CONFLICT DO NOTHING), so existing departures keep their original dates.
 */
export async function seedDevelopmentData(dataSource: DataSource, options: SeedOptions): Promise<SeedSummary> {
    return dataSource.transaction(async (manager) => {
        const summary: SeedSummary = { tripsInserted: 0, tiersInserted: 0, cashiersInserted: 0 };
        for (const trip of SEED_TRIPS) {
            summary.tripsInserted += await insertTrip(manager, trip);
            summary.tiersInserted += await insertTiers(manager, trip);
        }
        summary.cashiersInserted = await insertCashier(manager, options.posApiKey);
        return summary;
    });
}
