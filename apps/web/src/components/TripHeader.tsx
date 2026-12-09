import type { TripDetail } from '../api/types';
import { formatDeparture } from '../lib/format';
import { Badge, type BadgeTone } from './Badge';
import { BusIcon } from './icons';
import { PageHeading } from './PageHeading';

function saleBadge(trip: TripDetail): { tone: BadgeTone; label: string } {
    if (trip.status === 'CANCELLED') {
        return { tone: 'danger', label: 'Cancelled' };
    }
    return trip.salesOpen ? { tone: 'success', label: 'On sale' } : { tone: 'warning', label: 'Sales closed' };
}

/** The trip card above a checkout: sale status, route as the page heading, and departure. */
export function TripHeader({ trip }: { trip: TripDetail }) {
    const sale = saleBadge(trip);
    return (
        <section className="card trip-header">
            <div className="trip-header__status">
                <BusIcon />
                <Badge tone={sale.tone}>{sale.label}</Badge>
            </div>
            <PageHeading>{`${trip.origin} to ${trip.destination}`}</PageHeading>
            <p className="muted">{formatDeparture(trip.departureAt)}</p>
        </section>
    );
}
