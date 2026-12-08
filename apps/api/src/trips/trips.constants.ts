export const DEFAULT_PAGE_SIZE = 20;
export const MAX_PAGE_SIZE = 50;

/**
 * The only ORDER BY clauses the search may use. SQL never receives a sort coming from the request:
 * the repository picks a clause from this list (the contract exposes no sort parameter yet).
 */
export const TripSearchOrder = {
    DepartureAsc: 't.departure_at ASC, t.id ASC',
} as const;

export type TripSearchOrder = (typeof TripSearchOrder)[keyof typeof TripSearchOrder];

export const DEFAULT_TRIP_SEARCH_ORDER: TripSearchOrder = TripSearchOrder.DepartureAsc;
