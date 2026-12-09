import { Link, useParams } from 'react-router';
import { ApiError, getTrip } from '../api/client';
import { CheckoutForm } from '../checkout/CheckoutForm';
import { ArrowLeftIcon } from '../components/icons';
import { EmptyNotice } from '../components/EmptyNotice';
import { ErrorNotice } from '../components/ErrorNotice';
import { LoadingNotice } from '../components/LoadingNotice';
import { PageHeading } from '../components/PageHeading';
import { TripHeader } from '../components/TripHeader';
import { useApiResource } from '../hooks/use-api-resource';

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
            <Link to="/" className="back-link">
                <ArrowLeftIcon />
                Back to search
            </Link>
            <CheckoutForm key={trip.id} trip={trip} header={<TripHeader trip={trip} />} onAvailabilityStale={reload} />
        </>
    );
}
