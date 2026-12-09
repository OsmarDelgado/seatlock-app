import { describe, expect, it } from 'vitest';
import { normalizeFolioInput, readFolioParam, validateLookupForm } from './lookup-form';

describe('normalizeFolioInput', () => {
    it('trims and upper-cases', () => {
        expect(normalizeFolioInput('  slk-7k3m-q9xd-2hpa ')).toBe('SLK-7K3M-Q9XD-2HPA');
    });
});

describe('validateLookupForm', () => {
    const valid = { folio: 'SLK-7K3M-Q9XD-2HPA', email: 'ana@example.com' };

    it('accepts a well-formed folio and email', () => {
        expect(validateLookupForm(valid)).toEqual({});
    });

    it('accepts a lower-case folio', () => {
        expect(validateLookupForm({ ...valid, folio: 'slk-7k3m-q9xd-2hpa' })).toEqual({});
    });

    it('requires both fields', () => {
        const errors = validateLookupForm({ folio: '  ', email: '' });
        expect(errors.folio).toMatch(/enter your folio/i);
        expect(errors.email).toMatch(/enter the email/i);
    });

    it('rejects a folio with the wrong shape', () => {
        expect(validateLookupForm({ ...valid, folio: 'SLK-7K3M-Q9XD' }).folio).toMatch(/SLK-XXXX-XXXX-XXXX/);
        expect(validateLookupForm({ ...valid, folio: 'ABC-7K3M-Q9XD-2HPA' }).folio).toBeDefined();
    });

    it('rejects symbols outside the Crockford alphabet (I, L, O, U)', () => {
        for (const letter of ['I', 'L', 'O', 'U']) {
            expect(validateLookupForm({ ...valid, folio: `SLK-${letter}K3M-Q9XD-2HPA` }).folio).toBeDefined();
        }
    });

    it('rejects an invalid or oversized email', () => {
        expect(validateLookupForm({ ...valid, email: 'ana@' }).email).toMatch(/valid email/i);
        expect(validateLookupForm({ ...valid, email: `${'a'.repeat(250)}@x.io` }).email).toMatch(/at most/i);
    });
});

describe('readFolioParam', () => {
    it('prefills from ?folio=, normalised', () => {
        expect(readFolioParam(new URLSearchParams('folio=slk-7k3m-q9xd-2hpa'))).toBe('SLK-7K3M-Q9XD-2HPA');
    });

    it('is empty when missing or absurdly long', () => {
        expect(readFolioParam(new URLSearchParams(''))).toBe('');
        expect(readFolioParam(new URLSearchParams(`folio=${'A'.repeat(200)}`))).toBe('');
    });
});
