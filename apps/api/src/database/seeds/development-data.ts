import { TripStatus } from '../../trips/entities/trip.entity.js';

/** Fixed ids keep the seed idempotent and let tests and manual checks address each scenario. */
export const SeedTripId = {
    MexicoCityGuadalajaraMorning: '00000000-0000-4000-8000-000000000101',
    MexicoCityGuadalajaraNight: '00000000-0000-4000-8000-000000000102',
    MexicoCityQueretaroMorning: '00000000-0000-4000-8000-000000000103',
    MexicoCityQueretaroEvening: '00000000-0000-4000-8000-000000000104',
    MexicoCityQueretaroCancelled: '00000000-0000-4000-8000-000000000105',
    GuadalajaraMonterreyAfternoon: '00000000-0000-4000-8000-000000000106',
    GuadalajaraMonterreyInsideCutoff: '00000000-0000-4000-8000-000000000107',
} as const;

export const SEED_CASHIER_ID = '00000000-0000-4000-8000-000000000301';
export const SEED_CASHIER_NAME = 'Development cashier';

/** What a departure offset is added to: the start of the current UTC day, or the current instant. */
export const DepartureAnchor = {
    StartOfToday: 'start_of_today',
    Now: 'now',
} as const;

export type DepartureAnchor = (typeof DepartureAnchor)[keyof typeof DepartureAnchor];

export interface SeedTier {
    id: string;
    code: string;
    name: string;
    priceCents: number;
    capacity: number;
}

export interface SeedTrip {
    id: string;
    origin: string;
    destination: string;
    anchor: DepartureAnchor;
    /** Postgres interval added to the anchor, so departures are always relative to when the seed runs. */
    departureOffset: string;
    status: TripStatus;
    tiers: SeedTier[];
}

/** Prices in MXN cents. Offsets from the start of the UTC day; Mexico City is UTC-6. */
export const SEED_TRIPS: SeedTrip[] = [
    {
        id: SeedTripId.MexicoCityGuadalajaraMorning,
        origin: 'Ciudad de México',
        destination: 'Guadalajara',
        anchor: DepartureAnchor.StartOfToday,
        departureOffset: '1 day 14:00',
        status: TripStatus.Scheduled,
        tiers: [
            {
                id: '00000000-0000-4000-8000-000000000211',
                code: 'GENERAL',
                name: 'General',
                priceCents: 65000,
                capacity: 40,
            },
            {
                id: '00000000-0000-4000-8000-000000000212',
                code: 'PREFERRED',
                name: 'Preferred',
                priceCents: 98000,
                capacity: 12,
            },
        ],
    },
    // Sold-out scenario: the GENERAL tier holds only 2 seats.
    {
        id: SeedTripId.MexicoCityGuadalajaraNight,
        origin: 'Ciudad de México',
        destination: 'Guadalajara',
        anchor: DepartureAnchor.StartOfToday,
        departureOffset: '2 days 04:30',
        status: TripStatus.Scheduled,
        tiers: [
            {
                id: '00000000-0000-4000-8000-000000000221',
                code: 'GENERAL',
                name: 'General',
                priceCents: 65000,
                capacity: 2,
            },
            {
                id: '00000000-0000-4000-8000-000000000222',
                code: 'PREFERRED',
                name: 'Preferred',
                priceCents: 98000,
                capacity: 10,
            },
        ],
    },
    {
        id: SeedTripId.MexicoCityQueretaroMorning,
        origin: 'Ciudad de México',
        destination: 'Querétaro',
        anchor: DepartureAnchor.StartOfToday,
        departureOffset: '1 day 13:00',
        status: TripStatus.Scheduled,
        tiers: [
            {
                id: '00000000-0000-4000-8000-000000000231',
                code: 'GENERAL',
                name: 'General',
                priceCents: 32000,
                capacity: 40,
            },
            {
                id: '00000000-0000-4000-8000-000000000232',
                code: 'PREFERRED',
                name: 'Preferred',
                priceCents: 48000,
                capacity: 12,
            },
        ],
    },
    {
        id: SeedTripId.MexicoCityQueretaroEvening,
        origin: 'Ciudad de México',
        destination: 'Querétaro',
        anchor: DepartureAnchor.StartOfToday,
        departureOffset: '3 days 01:00',
        status: TripStatus.Scheduled,
        tiers: [
            {
                id: '00000000-0000-4000-8000-000000000241',
                code: 'GENERAL',
                name: 'General',
                priceCents: 32000,
                capacity: 40,
            },
            {
                id: '00000000-0000-4000-8000-000000000242',
                code: 'PREFERRED',
                name: 'Preferred',
                priceCents: 48000,
                capacity: 12,
            },
        ],
    },
    // TRIP_NOT_ON_SALE scenario: cancelled trip.
    {
        id: SeedTripId.MexicoCityQueretaroCancelled,
        origin: 'Ciudad de México',
        destination: 'Querétaro',
        anchor: DepartureAnchor.StartOfToday,
        departureOffset: '4 days 16:00',
        status: TripStatus.Cancelled,
        tiers: [
            {
                id: '00000000-0000-4000-8000-000000000251',
                code: 'GENERAL',
                name: 'General',
                priceCents: 32000,
                capacity: 40,
            },
            {
                id: '00000000-0000-4000-8000-000000000252',
                code: 'PREFERRED',
                name: 'Preferred',
                priceCents: 48000,
                capacity: 12,
            },
        ],
    },
    {
        id: SeedTripId.GuadalajaraMonterreyAfternoon,
        origin: 'Guadalajara',
        destination: 'Monterrey',
        anchor: DepartureAnchor.StartOfToday,
        departureOffset: '2 days 21:00',
        status: TripStatus.Scheduled,
        tiers: [
            {
                id: '00000000-0000-4000-8000-000000000261',
                code: 'GENERAL',
                name: 'General',
                priceCents: 89000,
                capacity: 40,
            },
            {
                id: '00000000-0000-4000-8000-000000000262',
                code: 'PREFERRED',
                name: 'Preferred',
                priceCents: 132000,
                capacity: 12,
            },
        ],
    },
    // TRIP_NOT_ON_SALE scenario: departs inside the 30-minute sales cutoff.
    {
        id: SeedTripId.GuadalajaraMonterreyInsideCutoff,
        origin: 'Guadalajara',
        destination: 'Monterrey',
        anchor: DepartureAnchor.Now,
        departureOffset: '20 minutes',
        status: TripStatus.Scheduled,
        tiers: [
            {
                id: '00000000-0000-4000-8000-000000000271',
                code: 'GENERAL',
                name: 'General',
                priceCents: 89000,
                capacity: 40,
            },
            {
                id: '00000000-0000-4000-8000-000000000272',
                code: 'PREFERRED',
                name: 'Preferred',
                priceCents: 132000,
                capacity: 12,
            },
        ],
    },
];
