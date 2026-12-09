import { describe, expect, it } from 'vitest';
import { computeRequestHash, type RequestHashInput } from './idempotency.js';

const BASE_INPUT: RequestHashInput = {
    scope: 'web',
    tripId: '7d1f5a0e-3c4b-4a7e-9f10-2b3c4d5e6f70',
    items: [
        { tierCode: 'GENERAL', quantity: 2 },
        { tierCode: 'PREFERRED', quantity: 1 },
    ],
    buyer: { name: 'Osmar Delgado', email: 'osmar@example.com' },
    paymentToken: 'tok_success',
};

function hashWith(overrides: Partial<RequestHashInput>): string {
    return computeRequestHash({ ...BASE_INPUT, ...overrides });
}

describe('computeRequestHash', () => {
    const baseHash = computeRequestHash(BASE_INPUT);

    it('is a 64-character lowercase hex SHA-256 digest', () => {
        expect(baseHash).toMatch(/^[0-9a-f]{64}$/);
    });

    it('is deterministic', () => {
        expect(computeRequestHash(structuredClone(BASE_INPUT))).toBe(baseHash);
    });

    it('does not depend on the order of the items', () => {
        expect(hashWith({ items: [...BASE_INPUT.items].reverse() })).toBe(baseHash);
    });

    it('does not depend on the email case or surrounding whitespace', () => {
        expect(hashWith({ buyer: { name: 'Osmar Delgado', email: '  OSMAR@Example.COM ' } })).toBe(baseHash);
    });

    it('does not depend on whitespace around the buyer name', () => {
        expect(hashWith({ buyer: { name: ' Osmar Delgado  ', email: 'osmar@example.com' } })).toBe(baseHash);
    });

    it('treats a missing buyer like a null buyer', () => {
        expect(hashWith({ buyer: undefined })).toBe(hashWith({ buyer: null }));
        expect(hashWith({ buyer: null })).not.toBe(baseHash);
    });

    it.each<[string, Partial<RequestHashInput>]>([
        ['payment token', { paymentToken: 'tok_declined' }],
        ['scope', { scope: 'pos:5b7e1c2d-0000-4000-8000-000000000001' }],
        ['trip', { tripId: '0a1b2c3d-4e5f-4a6b-8c7d-8e9f0a1b2c3d' }],
        ['quantity', { items: [{ tierCode: 'GENERAL', quantity: 3 }, BASE_INPUT.items[1]] }],
        ['tier code', { items: [{ tierCode: 'GENERAL', quantity: 2 }] }],
        ['buyer name', { buyer: { name: 'Another Buyer', email: 'osmar@example.com' } }],
        ['buyer email', { buyer: { name: 'Osmar Delgado', email: 'other@example.com' } }],
    ])('changes when the %s changes', (_field, overrides) => {
        expect(hashWith(overrides)).not.toBe(baseHash);
    });
});
