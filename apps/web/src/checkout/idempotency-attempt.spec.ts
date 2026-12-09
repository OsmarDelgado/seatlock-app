import { describe, expect, it } from 'vitest';
import type { CreatePosPurchaseBody, CreatePurchaseBody } from '../api/types';
import { fingerprintOf, keyForAttempt, toCreatePurchaseBody } from './idempotency-attempt';

const BODY: CreatePurchaseBody = {
    tripId: 'trip-1',
    items: [
        { tierCode: 'GENERAL', quantity: 2 },
        { tierCode: 'PREFERRED', quantity: 1 },
    ],
    buyer: { name: 'Ana Perez', email: 'ana@example.com' },
    payment: { token: 'tok_success' },
};

function counter() {
    let count = 0;
    return () => `key-${String(++count)}`;
}

describe('toCreatePurchaseBody', () => {
    it('keeps only tiers with tickets, sorted by code, with a trimmed buyer', () => {
        const body = toCreatePurchaseBody({
            tripId: 'trip-1',
            quantities: { PREFERRED: 1, GENERAL: 2, EMPTY: 0 },
            name: '  Ana Perez ',
            email: ' ana@example.com ',
            paymentToken: 'tok_success',
        });
        expect(body).toEqual(BODY);
    });
});

describe('fingerprintOf', () => {
    it('is stable for the same payload however the items are ordered', () => {
        const reordered = { ...BODY, items: [...BODY.items].reverse() };
        expect(fingerprintOf(reordered)).toBe(fingerprintOf(BODY));
    });

    it('ignores the case of the email, as the API does', () => {
        const upper = { ...BODY, buyer: { ...BODY.buyer, email: 'ANA@Example.com' } };
        expect(fingerprintOf(upper)).toBe(fingerprintOf(BODY));
    });

    it.each([
        ['trip', { ...BODY, tripId: 'trip-2' }],
        ['quantity', { ...BODY, items: [{ tierCode: 'GENERAL', quantity: 3 }, BODY.items[1]] }],
        ['tier', { ...BODY, items: [BODY.items[0]] }],
        ['buyer name', { ...BODY, buyer: { ...BODY.buyer, name: 'Ana P.' } }],
        ['buyer email', { ...BODY, buyer: { ...BODY.buyer, email: 'other@example.com' } }],
        ['payment token', { ...BODY, payment: { token: 'tok_declined' } }],
    ])('changes when the %s changes', (_name, changed) => {
        expect(fingerprintOf(changed)).not.toBe(fingerprintOf(BODY));
    });
});

describe('keyForAttempt', () => {
    it('creates a key for the first attempt', () => {
        expect(keyForAttempt(undefined, BODY, counter()).key).toBe('key-1');
    });

    it('keeps the key for a retry of the identical payload', () => {
        const newKey = counter();
        const first = keyForAttempt(undefined, BODY, newKey);
        const retry = keyForAttempt(first, structuredClone(BODY), newKey);
        expect(retry.key).toBe(first.key);
        expect(newKey()).toBe('key-2');
    });

    it('creates a new key when the payload changes', () => {
        const newKey = counter();
        const first = keyForAttempt(undefined, BODY, newKey);
        const changed = keyForAttempt(first, { ...BODY, payment: { token: 'tok_declined' } }, newKey);
        expect(changed.key).not.toBe(first.key);
    });

    it('never reuses an older key after going back to an earlier payload', () => {
        const newKey = counter();
        const first = keyForAttempt(undefined, BODY, newKey);
        const other = keyForAttempt(first, { ...BODY, tripId: 'trip-2' }, newKey);
        const back = keyForAttempt(other, BODY, newKey);
        expect(back.key).not.toBe(first.key);
    });
});

describe('fingerprintOf without a buyer (anonymous POS sale)', () => {
    const ANONYMOUS: CreatePosPurchaseBody = {
        tripId: 'trip-1',
        items: BODY.items,
        payment: { token: 'tok_success' },
    };

    it('is stable, and the same for an absent buyer and an explicit undefined', () => {
        expect(fingerprintOf(ANONYMOUS)).toBe(fingerprintOf({ ...ANONYMOUS, buyer: undefined }));
        expect(fingerprintOf(ANONYMOUS)).toBe(fingerprintOf(structuredClone(ANONYMOUS)));
    });

    it('differs from the same sale with a buyer', () => {
        expect(fingerprintOf(ANONYMOUS)).not.toBe(fingerprintOf({ ...ANONYMOUS, buyer: BODY.buyer }));
    });

    it('does not change the fingerprint of a web payload', () => {
        expect(fingerprintOf(BODY)).toBe(
            JSON.stringify({
                tripId: 'trip-1',
                items: [
                    ['GENERAL', 2],
                    ['PREFERRED', 1],
                ],
                buyer: ['Ana Perez', 'ana@example.com'],
                token: 'tok_success',
            }),
        );
    });

    it('keeps the key for an identical anonymous retry and renews it when a buyer is added', () => {
        const newKey = counter();
        const first = keyForAttempt(undefined, ANONYMOUS, newKey);
        expect(keyForAttempt(first, structuredClone(ANONYMOUS), newKey).key).toBe(first.key);
        expect(keyForAttempt(first, { ...ANONYMOUS, buyer: BODY.buyer }, newKey).key).not.toBe(first.key);
    });
});
