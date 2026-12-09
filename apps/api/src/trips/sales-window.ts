import { TripStatus } from './entities/trip.entity.js';

const MS_PER_MINUTE = 60_000;

export interface SalesWindowInput {
    departureAt: Date;
    status: TripStatus;
    /** Passed in explicitly so the rule stays pure and testable. */
    now: Date;
    cutoffMinutes: number;
}

/** A trip is on sale while it is scheduled and `now < departureAt - cutoff`; exactly at the cutoff it is closed. */
export function isSalesOpen({ departureAt, status, now, cutoffMinutes }: SalesWindowInput): boolean {
    if (status !== TripStatus.Scheduled) {
        return false;
    }
    const salesCloseAt = departureAt.getTime() - cutoffMinutes * MS_PER_MINUTE;
    return now.getTime() < salesCloseAt;
}
