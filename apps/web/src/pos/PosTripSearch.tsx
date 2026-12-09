import { useState, type SubmitEvent } from 'react';
import { getTrips } from '../api/client';
import type { TripSummary } from '../api/types';
import { Badge } from '../components/Badge';
import { EmptyNotice } from '../components/EmptyNotice';
import { ErrorNotice } from '../components/ErrorNotice';
import { Field } from '../components/Field';
import { LoadingNotice } from '../components/LoadingNotice';
import { Money } from '../components/Money';
import { PageHeading } from '../components/PageHeading';
import { Route } from '../components/Route';
import { useApiResource } from '../hooks/use-api-resource';
import { formatDeparture } from '../lib/format';
import { readText } from '../lib/form-data';
import { seatAvailability } from '../lib/seat-availability';
import {
    MAX_PLACE_LENGTH,
    toSearchParams,
    validateSearchFilters,
    type SearchFilterErrors,
    type SearchFilters,
} from '../pages/search-filters';

const NO_FILTERS: SearchFilters = { origin: '', destination: '', date: '', page: 1 };

function TripRow({ trip, onChoose }: { trip: TripSummary; onChoose: (tripId: string) => void }) {
    const cancelled = trip.status === 'CANCELLED';
    const availability = seatAvailability(trip.availableTotal, { cancelled });
    const unavailable = cancelled || trip.availableTotal === 0;
    return (
        <li className="card pos-trip">
            <div className="pos-trip__main">
                <h3 className="pos-trip__route">
                    <Route origin={trip.origin} destination={trip.destination} />
                </h3>
                <p className="muted">{formatDeparture(trip.departureAt)}</p>
            </div>
            <div className="pos-trip__side">
                <Badge tone={availability.tone}>{availability.label}</Badge>
                {trip.minPriceCents !== null && trip.currency !== null && (
                    <p className="pos-trip__price">
                        From <Money cents={trip.minPriceCents} currency={trip.currency} />
                    </p>
                )}
                <button
                    type="button"
                    className="button"
                    disabled={unavailable}
                    aria-label={`Sell tickets for ${trip.origin} to ${trip.destination}, ${formatDeparture(trip.departureAt)}`}
                    onClick={() => {
                        onChoose(trip.id);
                    }}
                >
                    Sell
                </button>
            </div>
        </li>
    );
}

function TripResults({ filters, onChoose }: { filters: SearchFilters; onChoose: (tripId: string) => void }) {
    const { state, reload } = useApiResource(toSearchParams(filters).toString(), (signal) =>
        getTrips({ origin: filters.origin, destination: filters.destination, date: filters.date }, signal),
    );
    if (state.status === 'loading') {
        return <LoadingNotice>Searching trips…</LoadingNotice>;
    }
    if (state.status === 'error') {
        return <ErrorNotice error={state.error} onRetry={reload} />;
    }
    const { items, total } = state.data;
    if (items.length === 0) {
        return <EmptyNotice>No trips match this search. Try other dates or places.</EmptyNotice>;
    }
    return (
        <>
            <p className="muted" role="status">
                {items.length < total
                    ? `Showing the first ${String(items.length)} of ${String(total)} trips. Narrow the search to see others.`
                    : `${String(total)} ${total === 1 ? 'trip' : 'trips'} found.`}
            </p>
            <ul className="trip-list">
                {items.map((trip) => (
                    <TripRow key={trip.id} trip={trip} onChoose={onChoose} />
                ))}
            </ul>
        </>
    );
}

/** Finds the trip to sell: the same filters as the public search, kept in this page's state (no URL). */
export function PosTripSearch({ onChoose }: { onChoose: (tripId: string) => void }) {
    const [filters, setFilters] = useState<SearchFilters>(NO_FILTERS);
    const [errors, setErrors] = useState<SearchFilterErrors>({});

    const handleSubmit = (event: SubmitEvent<HTMLFormElement>) => {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        const next: SearchFilters = {
            origin: readText(data, 'origin'),
            destination: readText(data, 'destination'),
            date: readText(data, 'date'),
            page: 1,
        };
        const found = validateSearchFilters(next);
        setErrors(found);
        if (Object.keys(found).length === 0) {
            setFilters(next);
        }
    };

    return (
        <>
            <section className="card">
                <PageHeading>Find a trip</PageHeading>
                <p className="lead">Search the trip the customer wants, then choose Sell.</p>
                <form className="form-row form-row--search" onSubmit={handleSubmit} noValidate>
                    <Field label="Origin" error={errors.origin}>
                        {(control) => (
                            <input
                                {...control}
                                name="origin"
                                defaultValue={filters.origin}
                                maxLength={MAX_PLACE_LENGTH}
                            />
                        )}
                    </Field>
                    <Field label="Destination" error={errors.destination}>
                        {(control) => (
                            <input
                                {...control}
                                name="destination"
                                defaultValue={filters.destination}
                                maxLength={MAX_PLACE_LENGTH}
                            />
                        )}
                    </Field>
                    <Field label="Date" hint="Leave empty to see upcoming trips." error={errors.date}>
                        {(control) => <input {...control} name="date" type="date" defaultValue={filters.date} />}
                    </Field>
                    <button type="submit" className="button form-row__submit">
                        Search
                    </button>
                </form>
            </section>
            <TripResults filters={filters} onChoose={onChoose} />
        </>
    );
}
