import { Link, useParams } from 'react-router';
import { ApiError, getTrip } from '../api/client';
import { CheckoutForm } from '../checkout/CheckoutForm';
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
            <PageHeading>{`${trip.origin} to ${trip.destination}`}</PageHeading>
            <p className="trip-meta">
                Departs {formatDeparture(trip.departureAt)}
                {trip.status === 'CANCELLED' && <span className="badge badge--muted">Cancelled</span>}
            </p>
            <CheckoutForm key={trip.id} trip={trip} onAvailabilityStale={reload} />
            <p>
                <Link to="/">Back to search</Link>
            </p>
        </>
    );
}
