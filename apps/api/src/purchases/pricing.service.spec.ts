import { describe, expect, it } from 'vitest';
import { PricingService } from './pricing.service.js';

describe('PricingService', () => {
    const pricing = new PricingService();

    it('computes each subtotal and the total in integer cents', () => {
        const quote = pricing.price([
            { quantity: 2, unitPriceCents: 45_000 },
            { quantity: 3, unitPriceCents: 62_550 },
        ]);

        expect(quote.lines.map((line) => line.subtotalCents)).toEqual([90_000, 187_650]);
        expect(quote.totalCents).toBe(277_650);
    });

    it('keeps the extra fields of every line', () => {
        const quote = pricing.price([{ tierId: 'tier-a', quantity: 1, unitPriceCents: 100 }]);

        expect(quote.lines).toEqual([{ tierId: 'tier-a', quantity: 1, unitPriceCents: 100, subtotalCents: 100 }]);
    });

    it('allows free tickets', () => {
        const quote = pricing.price([{ quantity: 4, unitPriceCents: 0 }]);

        expect(quote.totalCents).toBe(0);
    });

    it('totals zero for no lines', () => {
        expect(pricing.price([])).toEqual({ lines: [], totalCents: 0 });
    });

    it.each([
        { quantity: 0, unitPriceCents: 100 },
        { quantity: -1, unitPriceCents: 100 },
        { quantity: 1.5, unitPriceCents: 100 },
        { quantity: 1, unitPriceCents: -1 },
        { quantity: 1, unitPriceCents: 99.9 },
        { quantity: 1, unitPriceCents: Number.NaN },
    ])('rejects an invalid line %o', (line) => {
        expect(() => pricing.price([line])).toThrow(RangeError);
    });
});
