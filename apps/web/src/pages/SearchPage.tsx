import { useState, type SubmitEvent } from 'react';
import { Link, useSearchParams } from 'react-router';
import { getTrips } from '../api/client';
import type { TripSummary } from '../api/types';
import { Badge } from '../components/Badge';
import { BusIcon } from '../components/icons';
import { EmptyNotice } from '../components/EmptyNotice';
import { ErrorNotice } from '../components/ErrorNotice';
import { Field } from '../components/Field';
import { LoadingNotice } from '../components/LoadingNotice';
import { Money } from '../components/Money';
import { PageHeading } from '../components/PageHeading';
import { Pagination } from '../components/Pagination';
import { Route } from '../components/Route';
import { useApiResource } from '../hooks/use-api-resource';
import { formatDeparture, formatDepartureDate } from '../lib/format';
import { readText } from '../lib/form-data';
import { seatAvailability } from '../lib/seat-availability';
import {
    MAX_PLACE_LENGTH,
    pageCount,
    readSearchFilters,
    toSearchParams,
    validateSearchFilters,
    type SearchFilterErrors,
    type SearchFilters,
} from './search-filters';

function TripCard({ trip }: { trip: TripSummary }) {
    const cancelled = trip.status === 'CANCELLED';
    const availability = seatAvailability(trip.availableTotal, { cancelled });
    const unavailable = cancelled || trip.availableTotal === 0;
    return (
        <li className={unavailable ? 'card trip-card trip-card--unavailable' : 'card trip-card'}>
            <div className="trip-card__main">
                <div className="trip-card__status">
                    <BusIcon />
                    <Badge tone={availability.tone}>{availability.label}</Badge>
                </div>
                <h3 className="trip-card__route">
                    <Route origin={trip.origin} destination={trip.destination} />
                </h3>
                <p className="muted">{formatDeparture(trip.departureAt)}</p>
            </div>
            <div className="trip-card__side">
                {trip.minPriceCents !== null && trip.currency !== null && (
                    <p className="trip-card__price">
                        <span className="trip-card__from">
                            From <Money cents={trip.minPriceCents} currency={trip.currency} />
                        </span>
                        <span className="muted">per ticket</span>
                    </p>
                )}
                <Link
                    to={`/trips/${trip.id}`}
                    className="button button--secondary"
                    aria-label={`View trip ${trip.origin} to ${trip.destination}`}
                >
                    View trip
                </Link>
            </div>
        </li>
    );
}

/** "Origin → Destination · Wed, Dec 9, 2026": what the current filters ask for, empty without filters. */
function describeFilters({ origin, destination, date }: SearchFilters): string {
    let place = '';
    if (origin !== '' && destination !== '') {
        place = `${origin} → ${destination}`;
    } else if (origin !== '') {
        place = `From ${origin}`;
    } else if (destination !== '') {
        place = `To ${destination}`;
    }
    const day = date === '' ? '' : formatDepartureDate(`${date}T12:00:00Z`);
    return [place, day].filter((part) => part !== '').join(' · ');
}

function TripListSkeleton() {
    return (
        <ul className="trip-list" aria-hidden="true">
            {[1, 2, 3].map((n) => (
                <li key={n} className="card trip-card">
                    <div className="trip-card__main">
                        <span className="skeleton skeleton--badge" />
                        <span className="skeleton skeleton--route" />
                        <span className="skeleton skeleton--line" />
                    </div>
                </li>
            ))}
        </ul>
    );
}

function TripResults({ filters, onSearch }: { filters: SearchFilters; onSearch: (filters: SearchFilters) => void }) {
    const { state, reload } = useApiResource(toSearchParams(filters).toString(), (signal) =>
        getTrips({ ...filters, date: filters.date || undefined }, signal),
    );

    if (state.status === 'loading') {
        return (
            <>
                <LoadingNotice>Searching trips…</LoadingNotice>
                <TripListSkeleton />
            </>
        );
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
    const description = describeFilters(filters);
    return (
        <>
            <div className="results-heading">
                <h2>Available trips</h2>
                <p className="muted" role="status">
                    {total} {total === 1 ? 'trip' : 'trips'} found{description === '' ? '' : ` · ${description}`}
                </p>
            </div>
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
        <form className="form-row form-row--search" onSubmit={onSubmit} noValidate>
            <Field label="Origin" error={errors.origin}>
                {(control) => (
                    <input {...control} name="origin" defaultValue={filters.origin} maxLength={MAX_PLACE_LENGTH} />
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
            <section className="card">
                <PageHeading>Search trips</PageHeading>
                <p className="lead">Check live seat availability and lock your ticket at a transparent fare.</p>
                <SearchForm
                    key={searchParams.toString()}
                    filters={filters}
                    errors={hasUrlErrors ? urlErrors : errors}
                    onSubmit={handleSubmit}
                />
            </section>
            {!hasUrlErrors && <TripResults filters={filters} onSearch={search} />}
        </>
    );
}
