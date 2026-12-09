import { describe, expect, it } from 'vitest';
import type { TierDetail } from '../api/types';
import {
    clampQuantities,
    errorMessages,
    maxQuantityFor,
    orderLines,
    orderTotalCents,
    totalQuantity,
    validateCheckout,
} from './cart';

function tier(code: string, available: number, priceCents = 10000): TierDetail {
    return { code, name: code.toLowerCase(), priceCents, currency: 'MXN', capacity: 40, available };
}

const TIERS = [tier('GENERAL', 8, 25000), tier('PREFERRED', 3, 40000)];

describe('totals', () => {
    it('counts tickets across tiers', () => {
        expect(totalQuantity({ GENERAL: 2, PREFERRED: 1 })).toBe(3);
        expect(totalQuantity({})).toBe(0);
    });

    it('builds order lines for the tiers with tickets, in integer cents', () => {
        expect(orderLines(TIERS, { GENERAL: 2, PREFERRED: 0 })).toEqual([
            { tierCode: 'GENERAL', tierName: 'general', quantity: 2, unitPriceCents: 25000, subtotalCents: 50000 },
        ]);
    });

    it('sums the order total', () => {
        expect(orderTotalCents(TIERS, { GENERAL: 2, PREFERRED: 1 })).toBe(90000);
        expect(orderTotalCents(TIERS, {})).toBe(0);
    });
});

describe('maxQuantityFor', () => {
    it('is capped by what is available', () => {
        expect(maxQuantityFor(TIERS[1], TIERS, {})).toBe(3);
    });

    it('is capped by the tickets-per-purchase limit left for this tier', () => {
        // 9 tickets already picked in GENERAL: only 1 more fits, even for another tier.
        expect(maxQuantityFor(TIERS[1], TIERS, { GENERAL: 8, PREFERRED: 0 })).toBe(2);
        expect(maxQuantityFor(TIERS[0], TIERS, { GENERAL: 8, PREFERRED: 2 })).toBe(8);
    });

    it('counts the current selection of the tier itself as replaceable', () => {
        expect(maxQuantityFor(TIERS[0], TIERS, { GENERAL: 8 })).toBe(8);
    });

    it('is zero for a tier that is sold out', () => {
        expect(maxQuantityFor(tier('X', 0), [tier('X', 0)], {})).toBe(0);
    });

    it('is zero for a new tier once the distinct-tier limit is reached', () => {
        const many = ['A', 'B', 'C', 'D', 'E', 'F'].map((code) => tier(code, 5));
        const picked = { A: 1, B: 1, C: 1, D: 1, E: 1 };
        expect(maxQuantityFor(many[5], many, picked)).toBe(0);
        expect(maxQuantityFor(many[0], many, picked)).toBeGreaterThan(0);
    });
});

describe('clampQuantities', () => {
    it('lowers quantities to the refreshed availability and drops unknown or empty tiers', () => {
        expect(
            clampQuantities([tier('GENERAL', 1), tier('PREFERRED', 0)], { GENERAL: 4, PREFERRED: 2, GONE: 1 }),
        ).toEqual({
            GENERAL: 1,
        });
    });

    it('keeps quantities that still fit', () => {
        expect(clampQuantities(TIERS, { GENERAL: 2 })).toEqual({ GENERAL: 2 });
    });
});

describe('validateCheckout', () => {
    const valid = { quantities: { GENERAL: 1 }, name: 'Ana Perez', email: 'ana@example.com' };

    it('accepts a complete checkout', () => {
        expect(validateCheckout(valid)).toEqual({});
    });

    it('asks for at least one ticket', () => {
        expect(validateCheckout({ ...valid, quantities: {} }).tickets).toMatch(/at least one ticket/i);
    });

    it('asks for a name within the API limit', () => {
        expect(validateCheckout({ ...valid, name: '   ' }).name).toMatch(/name/i);
        expect(validateCheckout({ ...valid, name: 'x'.repeat(121) }).name).toMatch(/120/);
    });

    it.each(['', 'ana', 'ana@', '@example.com', 'ana@example', 'a na@example.com'])('rejects the email %j', (email) => {
        expect(validateCheckout({ ...valid, email }).email).toMatch(/email/i);
    });

    it('rejects an email longer than the API accepts', () => {
        expect(validateCheckout({ ...valid, email: `${'a'.repeat(250)}@x.co` }).email).toMatch(/254/);
    });
});

describe('errorMessages', () => {
    it('lists the messages in field order and skips missing ones', () => {
        expect(errorMessages({ email: 'e', tickets: 't' })).toEqual(['t', 'e']);
        expect(errorMessages({})).toEqual([]);
    });
});
