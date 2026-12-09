import { describe, expect, it } from 'vitest';
import { isCalendarDate } from './calendar-date.js';

describe('isCalendarDate', () => {
    it.each(['2031-03-10', '2028-02-29', '2000-02-29', '2031-12-31', '2031-01-01', '0001-01-01'])(
        'accepts the real date %s',
        (value) => {
            expect(isCalendarDate(value)).toBe(true);
        },
    );

    it.each([
        '2031-02-29',
        '1900-02-29',
        '2031-04-31',
        '2031-13-01',
        '2031-00-10',
        '2031-01-00',
        '0000-01-01',
        '2031-3-10',
        '20310310',
        '2031-03-10T00:00',
        ' 2031-03-10',
        '',
    ])('rejects %j', (value) => {
        expect(isCalendarDate(value)).toBe(false);
    });

    it('rejects values that are not strings', () => {
        expect(isCalendarDate(20310310)).toBe(false);
        expect(isCalendarDate(undefined)).toBe(false);
    });
});
