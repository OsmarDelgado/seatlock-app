import { describe, expect, it } from 'vitest';
import { seatAvailability } from './seat-availability';
import { LOW_SEATS_THRESHOLD } from './seat-availability-limits';

describe('seatAvailability', () => {
    it('is plentiful above the low-seats threshold', () => {
        expect(seatAvailability(LOW_SEATS_THRESHOLD + 1)).toEqual({
            tone: 'success',
            label: `${String(LOW_SEATS_THRESHOLD + 1)} seats left`,
        });
    });

    it('is low from one seat up to the threshold, inclusive', () => {
        expect(seatAvailability(LOW_SEATS_THRESHOLD)).toEqual({
            tone: 'warning',
            label: `${String(LOW_SEATS_THRESHOLD)} seats left`,
        });
        expect(seatAvailability(1)).toEqual({ tone: 'warning', label: '1 seat left' });
    });

    it('is sold out at zero seats', () => {
        expect(seatAvailability(0)).toEqual({ tone: 'danger', label: 'Sold out' });
    });

    it('is cancelled whatever the seat count', () => {
        expect(seatAvailability(12, { cancelled: true })).toEqual({ tone: 'danger', label: 'Cancelled' });
    });
});
