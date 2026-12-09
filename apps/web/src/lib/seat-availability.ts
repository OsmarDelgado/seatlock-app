import { LOW_SEATS_THRESHOLD } from './seat-availability-limits';

export type SeatTone = 'success' | 'warning' | 'danger';

export interface SeatAvailability {
    tone: SeatTone;
    /** Always text: colour alone never carries the availability. */
    label: string;
}

/** How a seat count reads on a badge: plenty (green), few left (amber), none or cancelled (red). */
export function seatAvailability(available: number, { cancelled = false } = {}): SeatAvailability {
    if (cancelled) {
        return { tone: 'danger', label: 'Cancelled' };
    }
    if (available <= 0) {
        return { tone: 'danger', label: 'Sold out' };
    }
    const label = `${String(available)} ${available === 1 ? 'seat' : 'seats'} left`;
    return { tone: available <= LOW_SEATS_THRESHOLD ? 'warning' : 'success', label };
}
