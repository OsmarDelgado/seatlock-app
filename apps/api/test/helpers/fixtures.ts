import type { DataSource } from 'typeorm';
import { hashPosKey } from '../../src/auth/cashier-key.js';

export interface TierFixture {
    code: string;
    name?: string;
    priceCents: number;
    currency?: string;
    capacity: number;
    reservedCount?: number;
    soldCount?: number;
}

export interface TripFixture {
    origin: string;
    destination: string;
    departureAt: Date;
    status?: 'SCHEDULED' | 'CANCELLED';
    tiers?: TierFixture[];
}

interface IdRow {
    id: string;
}

const DEFAULT_TIERS: TierFixture[] = [
    { code: 'GENERAL', priceCents: 50000, capacity: 40 },
    { code: 'PREFERRED', priceCents: 80000, capacity: 10 },
];

/** Inserts a trip with its tiers (two default tiers when none are given) and returns the trip id. */
export async function insertTripWithTiers(dataSource: DataSource, trip: TripFixture): Promise<string> {
    const rows: IdRow[] = await dataSource.query(
        `INSERT INTO trips (origin, destination, departure_at, status) VALUES ($1, $2, $3, $4) RETURNING id`,
        [trip.origin, trip.destination, trip.departureAt, trip.status ?? 'SCHEDULED'],
    );
    const tripId = rows[0].id;
    for (const tier of trip.tiers ?? DEFAULT_TIERS) {
        await dataSource.query(
            `INSERT INTO ticket_tiers (trip_id, code, name, price_cents, currency, capacity, reserved_count, sold_count)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
            [
                tripId,
                tier.code,
                tier.name ?? tier.code,
                tier.priceCents,
                tier.currency ?? 'MXN',
                tier.capacity,
                tier.reservedCount ?? 0,
                tier.soldCount ?? 0,
            ],
        );
    }
    return tripId;
}

/** A Date shifted from now by the given minutes (negative for the past). */
export function minutesFromNow(minutes: number): Date {
    return new Date(Date.now() + minutes * 60_000);
}

export interface CashierFixture {
    name: string;
    apiKey: string;
    active?: boolean;
}

/** Inserts a cashier whose key digest is computed like the seed and the guard do; returns the cashier id. */
export async function insertCashier(dataSource: DataSource, cashier: CashierFixture): Promise<string> {
    const rows: IdRow[] = await dataSource.query(
        `INSERT INTO cashiers (name, api_key_hash, active) VALUES ($1, $2, $3) RETURNING id`,
        [cashier.name, hashPosKey(cashier.apiKey), cashier.active ?? true],
    );
    return rows[0].id;
}
