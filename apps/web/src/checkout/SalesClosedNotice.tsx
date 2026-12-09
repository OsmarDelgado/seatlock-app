import type { TripDetail } from '../api/types';
import { Notice } from '../components/Notice';

function closedReason(trip: TripDetail): string {
    return trip.status === 'CANCELLED'
        ? 'This trip was cancelled, so tickets are not on sale.'
        : 'Sales for this trip are closed. Tickets are not on sale any more.';
}

/** Says why a trip cannot be bought; renders nothing while sales are open. */
export function SalesClosedNotice({ trip }: { trip: TripDetail }) {
    if (trip.salesOpen) {
        return null;
    }
    return (
        <Notice tone="warning" role="status">
            <p>{closedReason(trip)}</p>
        </Notice>
    );
}
