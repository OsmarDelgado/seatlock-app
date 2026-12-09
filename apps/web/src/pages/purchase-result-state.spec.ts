import { describe, expect, it } from 'vitest';
import type { Purchase } from '../api/types';
import { readResultState } from './purchase-result-state';

const PURCHASE = { folio: 'SLK-AAAA-BBBB-CCCC' } as Purchase;

describe('readResultState', () => {
    it('accepts a confirmed or pending outcome carrying a purchase', () => {
        const confirmed = { outcome: 'confirmed', purchase: PURCHASE, email: 'a@b.co' };
        const pending = { outcome: 'pending', purchase: PURCHASE, email: 'a@b.co' };
        expect(readResultState(confirmed)).toEqual(confirmed);
        expect(readResultState(pending)).toEqual(pending);
    });

    it('accepts an expired outcome carrying a folio', () => {
        const expired = { outcome: 'expired', folio: 'SLK-AAAA-BBBB-CCCC', email: 'a@b.co' };
        expect(readResultState(expired)).toEqual(expired);
    });

    it('rejects anything else', () => {
        expect(readResultState(null)).toBeUndefined();
        expect(readResultState('confirmed')).toBeUndefined();
        expect(readResultState({ outcome: 'confirmed', email: 'a@b.co' })).toBeUndefined();
        expect(readResultState({ outcome: 'expired', email: 'a@b.co' })).toBeUndefined();
        expect(readResultState({ outcome: 'weird', purchase: PURCHASE, email: 'a@b.co' })).toBeUndefined();
        expect(readResultState({ outcome: 'confirmed', purchase: PURCHASE })).toBeUndefined();
    });
});
