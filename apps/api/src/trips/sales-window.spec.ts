import { describe, expect, it } from 'vitest';
import { TripStatus } from './entities/trip.entity.js';
import { isSalesOpen } from './sales-window.js';

const DEPARTURE = new Date('2031-03-10T18:00:00Z');
const CUTOFF_MINUTES = 30;

function minutesBeforeDeparture(minutes: number): Date {
    return new Date(DEPARTURE.getTime() - minutes * 60_000);
}

describe('isSalesOpen', () => {
    it('is open for a scheduled trip before the cutoff', () => {
        expect(
            isSalesOpen({
                departureAt: DEPARTURE,
                status: TripStatus.Scheduled,
                now: minutesBeforeDeparture(31),
                cutoffMinutes: CUTOFF_MINUTES,
            }),
        ).toBe(true);
    });

    it('is open one millisecond before the cutoff', () => {
        const now = new Date(minutesBeforeDeparture(CUTOFF_MINUTES).getTime() - 1);

        expect(
            isSalesOpen({ departureAt: DEPARTURE, status: TripStatus.Scheduled, now, cutoffMinutes: CUTOFF_MINUTES }),
        ).toBe(true);
    });

    it('is closed exactly at the cutoff', () => {
        expect(
            isSalesOpen({
                departureAt: DEPARTURE,
                status: TripStatus.Scheduled,
                now: minutesBeforeDeparture(CUTOFF_MINUTES),
                cutoffMinutes: CUTOFF_MINUTES,
            }),
        ).toBe(false);
    });

    it('is closed inside the cutoff and after departure', () => {
        for (const minutes of [29, 0, -60]) {
            expect(
                isSalesOpen({
                    departureAt: DEPARTURE,
                    status: TripStatus.Scheduled,
                    now: minutesBeforeDeparture(minutes),
                    cutoffMinutes: CUTOFF_MINUTES,
                }),
            ).toBe(false);
        }
    });

    it('is closed for a cancelled trip even far from departure', () => {
        expect(
            isSalesOpen({
                departureAt: DEPARTURE,
                status: TripStatus.Cancelled,
                now: minutesBeforeDeparture(24 * 60),
                cutoffMinutes: CUTOFF_MINUTES,
            }),
        ).toBe(false);
    });

    it('with a zero cutoff closes exactly at departure', () => {
        const scheduled = { departureAt: DEPARTURE, status: TripStatus.Scheduled, cutoffMinutes: 0 };

        expect(isSalesOpen({ ...scheduled, now: new Date(DEPARTURE.getTime() - 1) })).toBe(true);
        expect(isSalesOpen({ ...scheduled, now: DEPARTURE })).toBe(false);
    });
});
