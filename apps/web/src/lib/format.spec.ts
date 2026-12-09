import { describe, expect, it } from 'vitest';
import { formatDeparture, formatDepartureDate, formatMoney, toDateInputValue } from './format';

describe('formatMoney', () => {
    it('formats integer cents as currency', () => {
        expect(formatMoney(125050, 'MXN')).toContain('1,250.50');
    });

    it('keeps two decimals for whole amounts', () => {
        expect(formatMoney(30000, 'MXN')).toContain('300.00');
    });

    it('handles zero', () => {
        expect(formatMoney(0, 'MXN')).toContain('0.00');
    });

    it('falls back to a plain amount for an invalid currency code', () => {
        expect(formatMoney(1500, 'not-a-currency')).toBe('15.00 not-a-currency');
    });
});

describe('formatDeparture', () => {
    it('renders the business-timezone wall clock, not UTC', () => {
        // 2031-03-10T03:30:00Z is 21:30 on 9 March in Mexico City (UTC-6, no DST).
        const text = formatDeparture('2031-03-10T03:30:00.000Z');
        expect(text).toContain('Mar 9, 2031');
        expect(text).toMatch(/9:30\s?PM/);
    });

    it('formats the date alone', () => {
        expect(formatDepartureDate('2031-03-10T03:30:00.000Z')).toBe('Sun, Mar 9, 2031');
    });
});

describe('toDateInputValue', () => {
    it('formats a date as YYYY-MM-DD', () => {
        expect(toDateInputValue(new Date(2031, 2, 9))).toBe('2031-03-09');
    });

    it('pads single-digit months and days', () => {
        expect(toDateInputValue(new Date(2031, 0, 5))).toBe('2031-01-05');
    });
});
