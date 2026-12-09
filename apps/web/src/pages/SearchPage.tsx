import { useState, type SubmitEvent } from 'react';
import { Link, useSearchParams } from 'react-router';
import { getTrips } from '../api/client';
import type { TripSummary } from '../api/types';
import { EmptyNotice } from '../components/EmptyNotice';
import { ErrorNotice } from '../components/ErrorNotice';
import { Field } from '../components/Field';
import { LoadingNotice } from '../components/LoadingNotice';
import { Money } from '../components/Money';
import { PageHeading } from '../components/PageHeading';
import { Pagination } from '../components/Pagination';
import { useApiResource } from '../hooks/use-api-resource';
import { formatDeparture } from '../lib/format';
import { readText } from '../lib/form-data';
import {
    MAX_PLACE_LENGTH,
    pageCount,
    readSearchFilters,
    toSearchParams,
    validateSearchFilters,
    type SearchFilterErrors,
    type SearchFilters,
} from './search-filters';

function availabilityLabel(trip: TripSummary): string {
    if (trip.status === 'CANCELLED') {
        return 'Cancelled';
    }
    return trip.availableTotal === 0 ? 'Sold out' : `${String(trip.availableTotal)} seats left`;
}

function TripCard({ trip }: { trip: TripSummary }) {
    const label = availabilityLabel(trip);
    const unavailable = trip.status === 'CANCELLED' || trip.availableTotal === 0;
    return (
        <li className="card trip-card">
            <div>
                <h2 className="trip-card__route">
                    <Link to={`/trips/${trip.id}`}>
                        {trip.origin} to {trip.destination}
                    </Link>
                </h2>
                <p className="muted">{formatDeparture(trip.departureAt)}</p>
            </div>
            <div className="trip-card__side">
                {trip.minPriceCents !== null && trip.currency !== null && (
                    <p>
                        From <Money cents={trip.minPriceCents} currency={trip.currency} />
                    </p>
                )}
                <p className={unavailable ? 'badge badge--muted' : 'badge'}>{label}</p>
            </div>
        </li>
    );
}

function TripResults({ filters, onSearch }: { filters: SearchFilters; onSearch: (filters: SearchFilters) => void }) {
    const { state, reload } = useApiResource(toSearchParams(filters).toString(), (signal) =>
        getTrips({ ...filters, date: filters.date || undefined }, signal),
    );

    if (state.status === 'loading') {
        return <LoadingNotice>Searching trips…</LoadingNotice>;
    }
    if (state.status === 'error') {
        return <ErrorNotice error={state.error} onRetry={reload} />;
    }
    const { items, total, limit, page } = state.data;
    if (items.length === 0 && total > 0) {
        return (
            <EmptyNotice>
                <p>There are no trips on this page.</p>
                <button
                    type="button"
                    className="button button--secondary"
                    onClick={() => onSearch({ ...filters, page: 1 })}
                >
                    Go to the first page
                </button>
            </EmptyNotice>
        );
    }
    if (items.length === 0) {
        return <EmptyNotice>No trips match your search. Try other dates or places.</EmptyNotice>;
    }
    const pages = pageCount(total, limit);
    return (
        <>
            <p role="status">
                {total} {total === 1 ? 'trip' : 'trips'} found
            </p>
            <ul className="trip-list">
                {items.map((trip) => (
                    <TripCard key={trip.id} trip={trip} />
                ))}
            </ul>
            {pages > 1 && (
                <Pagination
                    page={page}
                    pageCount={pages}
                    hrefForPage={(target) => {
                        const query = toSearchParams({ ...filters, page: target }).toString();
                        return query === '' ? '/' : `/?${query}`;
                    }}
                />
            )}
        </>
    );
}

interface SearchFormProps {
    filters: SearchFilters;
    errors: SearchFilterErrors;
    onSubmit: (event: SubmitEvent<HTMLFormElement>) => void;
}

function SearchForm({ filters, errors, onSubmit }: SearchFormProps) {
    return (
        <form className="card search-form" onSubmit={onSubmit} noValidate>
            <Field label="From" error={errors.origin}>
                {(control) => (
                    <input {...control} name="origin" defaultValue={filters.origin} maxLength={MAX_PLACE_LENGTH} />
                )}
            </Field>
            <Field label="To" error={errors.destination}>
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
            <button type="submit" className="button search-form__submit">
                Search trips
            </button>
        </form>
    );
}

export function SearchPage() {
    const [searchParams, setSearchParams] = useSearchParams();
    const [errors, setErrors] = useState<SearchFilterErrors>({});
    const filters = readSearchFilters(searchParams);
    const urlErrors = validateSearchFilters(filters);
    const hasUrlErrors = Object.keys(urlErrors).length > 0;

    const search = (next: SearchFilters) => {
        setSearchParams(toSearchParams(next));
    };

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
            search(next);
        }
    };

    return (
        <>
            <PageHeading>Search trips</PageHeading>
            <SearchForm
                key={searchParams.toString()}
                filters={filters}
                errors={hasUrlErrors ? urlErrors : errors}
                onSubmit={handleSubmit}
            />
            {!hasUrlErrors && <TripResults filters={filters} onSearch={search} />}
        </>
    );
}
