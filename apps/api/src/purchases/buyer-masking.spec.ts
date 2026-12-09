import { describe, expect, it } from 'vitest';
import { maskBuyerEmail, maskBuyerName } from './buyer-masking.js';

describe('maskBuyerName', () => {
    it('keeps two letters of the first name and the initial of the last one', () => {
        expect(maskBuyerName('Osmar Medina')).toBe('Os*** M.');
    });

    it('uses the last word as the surname when there are several', () => {
        expect(maskBuyerName('Ana Maria de la Cruz')).toBe('An*** C.');
    });

    it('masks a single word without an initial', () => {
        expect(maskBuyerName('Osmar')).toBe('Os***');
    });

    it('handles one-letter names and surrounding whitespace', () => {
        expect(maskBuyerName('  A   Lopez ')).toBe('A*** L.');
    });

    it('does not split a multi-unit character', () => {
        expect(maskBuyerName('Ñandú Pérez')).toBe('Ña*** P.');
    });

    it('returns null for an absent or blank name', () => {
        expect(maskBuyerName(null)).toBeNull();
        expect(maskBuyerName('   ')).toBeNull();
    });
});

describe('maskBuyerEmail', () => {
    it('keeps the first character of the local part and the whole domain', () => {
        expect(maskBuyerEmail('osmar@gmail.com')).toBe('o***@gmail.com');
    });

    it('splits on the last @', () => {
        expect(maskBuyerEmail('"a@b"@example.com')).toBe('"***@example.com');
    });

    it('never reveals a value without a domain', () => {
        expect(maskBuyerEmail('not-an-email')).toBe('***');
    });

    it('returns null for an absent email', () => {
        expect(maskBuyerEmail(null)).toBeNull();
    });
});
