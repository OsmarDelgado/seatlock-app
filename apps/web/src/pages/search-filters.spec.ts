import { describe, expect, it } from 'vitest';
import { pageCount, readSearchFilters, toSearchParams, validateSearchFilters } from './search-filters';

describe('readSearchFilters', () => {
    it('reads and trims the filters from the query string', () => {
        const filters = readSearchFilters(
            new URLSearchParams('origin=%20Cancun%20&destination=Merida&date=2031-03-10&page=3'),
        );
        expect(filters).toEqual({ origin: 'Cancun', destination: 'Merida', date: '2031-03-10', page: 3 });
    });

    it('defaults to empty filters on page 1', () => {
        expect(readSearchFilters(new URLSearchParams(''))).toEqual({ origin: '', destination: '', date: '', page: 1 });
    });

    it.each(['0', '-2', 'abc', '1.5', ''])('falls back to page 1 for page=%j', (page) => {
        expect(readSearchFilters(new URLSearchParams({ page })).page).toBe(1);
    });
});

describe('toSearchParams', () => {
    it('omits empty filters and page 1', () => {
        const params = toSearchParams({ origin: 'Cancun', destination: '', date: '', page: 1 });
        expect(params.toString()).toBe('origin=Cancun');
    });

    it('keeps the page when it is not the first', () => {
        const params = toSearchParams({ origin: '', destination: '', date: '2031-03-10', page: 2 });
        expect(params.toString()).toBe('date=2031-03-10&page=2');
    });
});

describe('validateSearchFilters', () => {
    const base = { origin: '', destination: '', date: '', page: 1 };

    it('accepts empty and valid filters', () => {
        expect(validateSearchFilters(base)).toEqual({});
        expect(validateSearchFilters({ ...base, date: '2031-03-10' })).toEqual({});
    });

    it('rejects a malformed date', () => {
        expect(validateSearchFilters({ ...base, date: '10/03/2031' }).date).toMatch(/YYYY-MM-DD/);
    });

    it('rejects a date that does not exist', () => {
        expect(validateSearchFilters({ ...base, date: '2031-02-30' }).date).toMatch(/real date/);
    });

    it('rejects values longer than the API accepts', () => {
        const errors = validateSearchFilters({ ...base, origin: 'x'.repeat(81), destination: 'y'.repeat(81) });
        expect(errors.origin).toBeDefined();
        expect(errors.destination).toBeDefined();
    });
});

describe('pageCount', () => {
    it('rounds up and never drops below one page', () => {
        expect(pageCount(0, 20)).toBe(1);
        expect(pageCount(20, 20)).toBe(1);
        expect(pageCount(21, 20)).toBe(2);
    });
});
