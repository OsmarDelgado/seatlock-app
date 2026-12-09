import { describe, expect, it } from 'vitest';
import { normalizeLookupEmail, normalizeLookupFolio } from './purchase-lookup.js';

describe('normalizeLookupFolio', () => {
    it('trims and upper-cases the folio', () => {
        expect(normalizeLookupFolio('  slk-7k3m-q9xd-2hpa \n')).toBe('SLK-7K3M-Q9XD-2HPA');
    });

    it('keeps an already normalized folio', () => {
        expect(normalizeLookupFolio('SLK-7K3M-Q9XD-2HPA')).toBe('SLK-7K3M-Q9XD-2HPA');
    });
});

describe('normalizeLookupEmail', () => {
    it('trims and lower-cases the email', () => {
        expect(normalizeLookupEmail('  Maria@Example.COM ')).toBe('maria@example.com');
    });
});
