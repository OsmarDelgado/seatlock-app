import { ApiError, getTrip } from '../api/client';
import { ArrowLeftIcon } from '../components/icons';
import { EmptyNotice } from '../components/EmptyNotice';
import { ErrorNotice } from '../components/ErrorNotice';
import { LoadingNotice } from '../components/LoadingNotice';
import { PageHeading } from '../components/PageHeading';
import { TripHeader } from '../components/TripHeader';
import { useApiResource } from '../hooks/use-api-resource';
import { PosSaleForm } from './PosSaleForm';
import type { PosSaleResult } from './pos-session';

interface PosSaleProps {
    tripId: string;
    posKey: string;
    onDismiss: () => void;
    onFinished: (result: PosSaleResult) => void;
    onKeyRejected: (error: unknown) => void;
}

function BackToSearch({ onDismiss }: { onDismiss: () => void }) {
    return (
        <button type="button" className="button button--secondary page-action" onClick={onDismiss}>
            <ArrowLeftIcon />
            Choose another trip
        </button>
    );
}

/** Loads the chosen trip and offers the sale form for it. */
export function PosSale({ tripId, posKey, onDismiss, onFinished, onKeyRejected }: PosSaleProps) {
    const { state, reload } = useApiResource(`pos-trip:${tripId}`, (signal) => getTrip(tripId, signal));

    if (state.status === 'loading') {
        return (
            <>
                <PageHeading>Sell tickets</PageHeading>
                <LoadingNotice>Loading the trip…</LoadingNotice>
            </>
        );
    }
    if (state.status === 'error') {
        const missing = state.error instanceof ApiError && (state.error.status === 404 || state.error.status === 400);
        return (
            <>
                <PageHeading>{missing ? 'Trip not found' : 'Sell tickets'}</PageHeading>
                {missing ? (
                    <EmptyNotice>
                        <p>We could not find that trip. It may have been removed.</p>
                    </EmptyNotice>
                ) : (
                    <ErrorNotice error={state.error} onRetry={reload} />
                )}
                <BackToSearch onDismiss={onDismiss} />
            </>
        );
    }

    const trip = state.data;
    return (
        <>
            <BackToSearch onDismiss={onDismiss} />
            <PosSaleForm
                key={trip.id}
                trip={trip}
                posKey={posKey}
                header={<TripHeader trip={trip} />}
                onAvailabilityStale={reload}
                onFinished={onFinished}
                onKeyRejected={onKeyRejected}
            />
        </>
    );
}
