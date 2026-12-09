import { Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';
import type { TripStatus } from './entities/trip.entity.js';
import type { TripSearchOrder } from './trips.constants.js';

export interface TripSearchCriteria {
    origin?: string;
    destination?: string;
    /** `YYYY-MM-DD` local day; when absent only future departures match. */
    date?: string;
    /** IANA zone the local day belongs to (BUSINESS_TIMEZONE). */
    timeZone: string;
    limit: number;
    offset: number;
    order: TripSearchOrder;
}

export interface TripSummary {
    id: string;
    origin: string;
    destination: string;
    departureAt: Date;
    status: TripStatus;
    /** Cheapest tier price; null only for a trip without tiers. */
    minPriceCents: number | null;
    currency: string | null;
    availableTotal: number;
}

export interface TripSearchResult {
    items: TripSummary[];
    total: number;
}

interface TripSummaryRow {
    id: string;
    origin: string;
    destination: string;
    departure_at: Date;
    status: TripStatus;
    min_price_cents: number | null;
    currency: string | null;
    available_total: number;
}

export interface TierDetail {
    code: string;
    name: string;
    priceCents: number;
    currency: string;
    capacity: number;
    available: number;
}

export interface TripWithTiers {
    id: string;
    origin: string;
    destination: string;
    departureAt: Date;
    status: TripStatus;
    tiers: TierDetail[];
}

interface TripRow {
    id: string;
    origin: string;
    destination: string;
    departure_at: Date;
    status: TripStatus;
}

interface TierRow {
    code: string;
    name: string;
    price_cents: number;
    currency: string;
    capacity: number;
    available: number;
}

interface CountRow {
    total: number;
}

/*
 * Filters shared by the page and the count queries. Parameters: $1 origin, $2 destination, $3 date, $4 time zone.
 * lower() on both sides uses the (lower(origin), lower(destination), departure_at) index. The local-day window
 * is CLAUDE.md section 7: [date 00:00, date + 1 00:00) in the business time zone; without a date, only the future.
 */
const SEARCH_FILTERS = `
    ($1::text IS NULL OR lower(t.origin) = lower($1::text))
    AND ($2::text IS NULL OR lower(t.destination) = lower($2::text))
    AND (
        ($3::date IS NULL AND t.departure_at > now())
        OR (
            $3::date IS NOT NULL
            AND t.departure_at >= ($3::date::timestamp AT TIME ZONE $4::text)
            AND t.departure_at < (($3::date + 1)::timestamp AT TIME ZONE $4::text)
        )
    )
`;

function toTripSummary(row: TripSummaryRow): TripSummary {
    return {
        id: row.id,
        origin: row.origin,
        destination: row.destination,
        departureAt: row.departure_at,
        status: row.status,
        minPriceCents: row.min_price_cents,
        currency: row.currency,
        availableTotal: row.available_total,
    };
}

function toTierDetail(row: TierRow): TierDetail {
    return {
        code: row.code,
        name: row.name,
        priceCents: row.price_cents,
        currency: row.currency,
        capacity: row.capacity,
        available: row.available,
    };
}

@Injectable()
export class TripsRepository {
    constructor(private readonly dataSource: DataSource) {}

    async search(criteria: TripSearchCriteria): Promise<TripSearchResult> {
        const filterParams = [
            criteria.origin ?? null,
            criteria.destination ?? null,
            criteria.date ?? null,
            criteria.timeZone,
        ];

        // `criteria.order` comes from the TripSearchOrder allowlist, never from the request.
        const rows: TripSummaryRow[] = await this.dataSource.query(
            `
            SELECT t.id, t.origin, t.destination, t.departure_at, t.status,
                   MIN(tt.price_cents) AS min_price_cents,
                   (array_agg(tt.currency ORDER BY tt.price_cents, tt.code))[1] AS currency,
                   COALESCE(SUM(tt.capacity - tt.sold_count - tt.reserved_count), 0)::int AS available_total
            FROM trips t
            LEFT JOIN ticket_tiers tt ON tt.trip_id = t.id
            WHERE ${SEARCH_FILTERS}
            GROUP BY t.id
            ORDER BY ${criteria.order}
            LIMIT $5 OFFSET $6
            `,
            [...filterParams, criteria.limit, criteria.offset],
        );
        const counts: CountRow[] = await this.dataSource.query(
            `SELECT count(*)::int AS total FROM trips t WHERE ${SEARCH_FILTERS}`,
            filterParams,
        );

        return { items: rows.map(toTripSummary), total: counts[0].total };
    }

    /** The trip and its tiers, cheapest first (code breaks ties); null when the trip does not exist. */
    async findWithTiers(tripId: string): Promise<TripWithTiers | null> {
        const trips: TripRow[] = await this.dataSource.query(
            `SELECT id, origin, destination, departure_at, status FROM trips WHERE id = $1`,
            [tripId],
        );
        if (trips.length === 0) {
            return null;
        }
        const tiers: TierRow[] = await this.dataSource.query(
            `
            SELECT code, name, price_cents, currency, capacity,
                   capacity - sold_count - reserved_count AS available
            FROM ticket_tiers
            WHERE trip_id = $1
            ORDER BY price_cents ASC, code ASC
            `,
            [tripId],
        );
        const [trip] = trips;
        return {
            id: trip.id,
            origin: trip.origin,
            destination: trip.destination,
            departureAt: trip.departure_at,
            status: trip.status,
            tiers: tiers.map(toTierDetail),
        };
    }
}
