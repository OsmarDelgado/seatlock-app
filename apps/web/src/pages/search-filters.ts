export interface SearchFilters {
    origin: string;
    destination: string;
    /** `YYYY-MM-DD` or empty. */
    date: string;
    page: number;
}

export type SearchFilterErrors = Partial<Record<'origin' | 'destination' | 'date', string>>;

/** Mirrors the API's maximum for origin and destination; the API stays the authority. */
export const MAX_PLACE_LENGTH = 80;

const DATE_SHAPE = /^(\d{4})-(\d{2})-(\d{2})$/;

function readPage(raw: string | null): number {
    const page = Number(raw);
    return Number.isInteger(page) && page >= 1 ? page : 1;
}

/** Filters live in the URL: this reads them back, tolerating anything a person may have typed there. */
export function readSearchFilters(params: URLSearchParams): SearchFilters {
    return {
        origin: (params.get('origin') ?? '').trim(),
        destination: (params.get('destination') ?? '').trim(),
        date: (params.get('date') ?? '').trim(),
        page: readPage(params.get('page')),
    };
}

/** The shortest query string that reproduces the filters: empty values and page 1 are left out. */
export function toSearchParams(filters: SearchFilters): URLSearchParams {
    const params = new URLSearchParams();
    if (filters.origin !== '') {
        params.set('origin', filters.origin);
    }
    if (filters.destination !== '') {
        params.set('destination', filters.destination);
    }
    if (filters.date !== '') {
        params.set('date', filters.date);
    }
    if (filters.page > 1) {
        params.set('page', String(filters.page));
    }
    return params;
}

function isRealDate(value: string): boolean {
    const match = DATE_SHAPE.exec(value);
    if (match === null) {
        return false;
    }
    const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
    const date = new Date(Date.UTC(year, month - 1, day));
    return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

export function validateSearchFilters(filters: SearchFilters): SearchFilterErrors {
    const errors: SearchFilterErrors = {};
    if (filters.origin.length > MAX_PLACE_LENGTH) {
        errors.origin = `Use at most ${String(MAX_PLACE_LENGTH)} characters.`;
    }
    if (filters.destination.length > MAX_PLACE_LENGTH) {
        errors.destination = `Use at most ${String(MAX_PLACE_LENGTH)} characters.`;
    }
    if (filters.date !== '') {
        if (!DATE_SHAPE.test(filters.date)) {
            errors.date = 'Use the YYYY-MM-DD format.';
        } else if (!isRealDate(filters.date)) {
            errors.date = 'Enter a real date.';
        }
    }
    return errors;
}

export function pageCount(total: number, limit: number): number {
    return Math.max(1, Math.ceil(total / limit));
}
