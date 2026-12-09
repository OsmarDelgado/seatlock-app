import { Link, useParams } from 'react-router';
import { ApiError, getTrip } from '../api/client';
import type { TripDetail } from '../api/types';
import { CheckoutForm } from '../checkout/CheckoutForm';
import { Badge, type BadgeTone } from '../components/Badge';
import { ArrowLeftIcon, BusIcon } from '../components/icons';
import { EmptyNotice } from '../components/EmptyNotice';
import { ErrorNotice } from '../components/ErrorNotice';
import { LoadingNotice } from '../components/LoadingNotice';
import { PageHeading } from '../components/PageHeading';
import { useApiResource } from '../hooks/use-api-resource';
import { formatDeparture } from '../lib/format';

/** 404 for a trip that does not exist, 400 for an id that is not even a UUID: both read as "not found". */
function isMissingTrip(error: unknown): boolean {
    return error instanceof ApiError && (error.status === 404 || error.status === 400);
}

function saleBadge(trip: TripDetail): { tone: BadgeTone; label: string } {
    if (trip.status === 'CANCELLED') {
        return { tone: 'danger', label: 'Cancelled' };
    }
    return trip.salesOpen ? { tone: 'success', label: 'On sale' } : { tone: 'warning', label: 'Sales closed' };
}

function TripHeader({ trip }: { trip: TripDetail }) {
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

export function TripPage() {
    const { id = '' } = useParams();
    const { state, reload } = useApiResource(`trip:${id}`, (signal) => getTrip(id, signal));

    if (state.status === 'loading') {
        return (
            <>
                <PageHeading>Trip</PageHeading>
                <LoadingNotice>Loading the trip…</LoadingNotice>
            </>
        );
    }
    if (state.status === 'error') {
        return (
            <>
                <PageHeading>{isMissingTrip(state.error) ? 'Trip not found' : 'Trip'}</PageHeading>
                {isMissingTrip(state.error) ? (
                    <EmptyNotice>
                        <p>We could not find that trip. It may have been removed.</p>
                        <Link to="/">Search trips</Link>
                    </EmptyNotice>
                ) : (
                    <ErrorNotice error={state.error} onRetry={reload} />
                )}
            </>
        );
    }

    const trip = state.data;
    return (
        <>
            <Link to="/" className="back-link">
                <ArrowLeftIcon />
                Back to search
            </Link>
            <CheckoutForm key={trip.id} trip={trip} header={<TripHeader trip={trip} />} onAvailabilityStale={reload} />
        </>
    );
}
