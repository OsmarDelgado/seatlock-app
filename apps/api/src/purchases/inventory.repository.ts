import { Injectable } from '@nestjs/common';
import type { EntityManager } from 'typeorm';
import { updateReturning } from './update-returning.js';
import type { TripStatus } from '../trips/entities/trip.entity.js';

export interface TripForSale {
    id: string;
    departureAt: Date;
    status: TripStatus;
    /** The database clock (`now()` of the transaction): the single clock of the purchase flow. */
    databaseNow: Date;
}

export interface TierRef {
    id: string;
    code: string;
}

export interface ReservedTier {
    priceCents: number;
    currency: string;
}

interface TripForSaleRow {
    id: string;
    departure_at: Date;
    status: TripStatus;
    database_now: Date;
}

interface TierRefRow {
    id: string;
    code: string;
}

interface ReservedTierRow {
    price_cents: number;
    currency: string;
}

interface IdRow {
    id: string;
}

/** Every statement that reads trips for sale or moves the counters of `ticket_tiers`. */
@Injectable()
export class InventoryRepository {
    async findTripForSale(manager: EntityManager, tripId: string): Promise<TripForSale | null> {
        const rows: TripForSaleRow[] = await manager.query(
            `SELECT id, departure_at, status, now() AS database_now FROM trips WHERE id = $1`,
            [tripId],
        );
        if (rows.length === 0) {
            return null;
        }
        const [row] = rows;
        return { id: row.id, departureAt: row.departure_at, status: row.status, databaseNow: row.database_now };
    }

    /** The tiers of the trip whose code is in the list; unknown codes are simply absent from the result. */
    async findTiersByCode(manager: EntityManager, tripId: string, codes: readonly string[]): Promise<TierRef[]> {
        const rows: TierRefRow[] = await manager.query(
            `SELECT id, code FROM ticket_tiers WHERE trip_id = $1 AND code = ANY($2::text[])`,
            [tripId, codes],
        );
        return rows.map((row) => ({ id: row.id, code: row.code }));
    }

    /**
     * The real capacity check (CLAUDE.md section 6): the condition lives in the UPDATE, so two concurrent
     * purchases can never reserve the same seat. Returns null when there is not enough capacity.
     */
    async reserve(
        manager: EntityManager,
        tripId: string,
        tierId: string,
        quantity: number,
    ): Promise<ReservedTier | null> {
        const rows = await updateReturning<ReservedTierRow>(
            manager,
            `
            UPDATE ticket_tiers
            SET reserved_count = reserved_count + $3
            WHERE id = $1 AND trip_id = $2 AND capacity - sold_count - reserved_count >= $3
            RETURNING price_cents, currency
            `,
            [tierId, tripId, quantity],
        );
        if (rows.length === 0) {
            return null;
        }
        return { priceCents: rows[0].price_cents, currency: rows[0].currency };
    }

    /** Moves a reservation to sold. The CHECK constraints reject a counter that would go negative. */
    async confirmSold(manager: EntityManager, tierId: string, quantity: number): Promise<void> {
        const rows = await updateReturning<IdRow>(
            manager,
            `
            UPDATE ticket_tiers
            SET reserved_count = reserved_count - $2, sold_count = sold_count + $2
            WHERE id = $1
            RETURNING id
            `,
            [tierId, quantity],
        );
        if (rows.length === 0) {
            throw new Error('Tier to confirm no longer exists');
        }
    }

    async release(manager: EntityManager, tierId: string, quantity: number): Promise<void> {
        const rows = await updateReturning<IdRow>(
            manager,
            `UPDATE ticket_tiers SET reserved_count = reserved_count - $2 WHERE id = $1 RETURNING id`,
            [tierId, quantity],
        );
        if (rows.length === 0) {
            throw new Error('Tier to release no longer exists');
        }
    }
}
