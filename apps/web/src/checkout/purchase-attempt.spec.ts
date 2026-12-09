import { describe, expect, it, vi } from 'vitest';
import { ApiError, NetworkError } from '../api/client';
import type { CreatePurchaseBody, CreatePurchaseResult, Purchase } from '../api/types';
import {
    classifyPurchaseError,
    interpretPurchaseError,
    interpretPurchaseResult,
    retryOnceWhenInUse,
    submitPurchase,
} from './purchase-attempt';

const PURCHASE = { folio: 'SLK-AAAA-BBBB-CCCC' } as Purchase;
const EMAIL = 'ana@example.com';
const BODY = {} as CreatePurchaseBody;

function problem(status: number, code: string, extra: Partial<ConstructorParameters<typeof ApiError>[0]> = {}) {
    return new ApiError({ status, code, ...extra });
}

describe('interpretPurchaseResult', () => {
    it('sends a 201 to the confirmed result', () => {
        const result: CreatePurchaseResult = { status: 201, purchase: PURCHASE, replayed: false };
        expect(interpretPurchaseResult(result, EMAIL)).toEqual({
            kind: 'navigate',
            state: { outcome: 'confirmed', purchase: PURCHASE, email: EMAIL },
        });
    });

    it('sends a 202 to the pending result', () => {
        const result: CreatePurchaseResult = { status: 202, purchase: PURCHASE, replayed: true };
        expect(interpretPurchaseResult(result, EMAIL)).toEqual({
            kind: 'navigate',
            state: { outcome: 'pending', purchase: PURCHASE, email: EMAIL },
        });
    });
});

describe('interpretPurchaseError', () => {
    it('keeps a declined payment on the page', () => {
        expect(interpretPurchaseError(problem(402, 'PAYMENT_DECLINED', { folio: 'SLK-X' }), EMAIL)).toEqual({
            kind: 'declined',
        });
    });

    it('sends an expired reservation to the expired result with its folio', () => {
        expect(interpretPurchaseError(problem(409, 'PURCHASE_EXPIRED', { folio: 'SLK-X' }), EMAIL)).toEqual({
            kind: 'navigate',
            state: { outcome: 'expired', folio: 'SLK-X', email: EMAIL },
        });
    });

    it('treats an expired reservation without a folio as a plain failure', () => {
        const error = problem(409, 'PURCHASE_EXPIRED');
        expect(interpretPurchaseError(error, EMAIL)).toEqual({ kind: 'failed', error });
    });

    it('asks for fresh availability when capacity ran out', () => {
        expect(interpretPurchaseError(problem(409, 'INSUFFICIENT_CAPACITY'), EMAIL)).toEqual({ kind: 'capacity' });
    });

    it('waits the advertised time, at least one second, when the key is in use', () => {
        expect(interpretPurchaseError(problem(409, 'IDEMPOTENCY_KEY_IN_USE', { retryAfterSeconds: 3 }), EMAIL)).toEqual(
            {
                kind: 'retry-in-use',
                delaySeconds: 3,
            },
        );
        expect(interpretPurchaseError(problem(409, 'IDEMPOTENCY_KEY_IN_USE'), EMAIL)).toEqual({
            kind: 'retry-in-use',
            delaySeconds: 1,
        });
    });

    it.each([
        problem(400, 'VALIDATION_ERROR'),
        problem(404, 'TRIP_NOT_FOUND'),
        problem(404, 'TIER_NOT_FOUND'),
        problem(409, 'TRIP_NOT_ON_SALE'),
        problem(429, 'RATE_LIMITED', { retryAfterSeconds: 5 }),
        problem(500, 'INTERNAL_ERROR'),
        new NetworkError(),
        new Error('boom'),
    ])('reports %s as a failure to show', (error) => {
        expect(interpretPurchaseError(error, EMAIL)).toEqual({ kind: 'failed', error });
    });
});

describe('submitPurchase', () => {
    const confirmed: CreatePurchaseResult = { status: 201, purchase: PURCHASE, replayed: false };

    it('sends the body with the key and interprets the answer', async () => {
        const send = vi.fn().mockResolvedValue(confirmed);
        const outcome = await submitPurchase({ body: BODY, key: 'k', email: EMAIL, send, wait: vi.fn() });
        expect(send).toHaveBeenCalledWith(BODY, 'k');
        expect(outcome.kind).toBe('navigate');
    });

    it('retries once with the same key after waiting when the key is in use', async () => {
        const send = vi
            .fn()
            .mockRejectedValueOnce(problem(409, 'IDEMPOTENCY_KEY_IN_USE', { retryAfterSeconds: 2 }))
            .mockResolvedValueOnce(confirmed);
        const wait = vi.fn().mockResolvedValue(undefined);
        const outcome = await submitPurchase({ body: BODY, key: 'k', email: EMAIL, send, wait });
        expect(wait).toHaveBeenCalledWith(2000);
        expect(send).toHaveBeenCalledTimes(2);
        expect(send.mock.calls[1]).toEqual([BODY, 'k']);
        expect(outcome.kind).toBe('navigate');
    });

    it('gives up after a single retry and reports the failure', async () => {
        const busy = problem(409, 'IDEMPOTENCY_KEY_IN_USE');
        const send = vi.fn().mockRejectedValue(busy);
        const outcome = await submitPurchase({
            body: BODY,
            key: 'k',
            email: EMAIL,
            send,
            wait: vi.fn().mockResolvedValue(undefined),
        });
        expect(send).toHaveBeenCalledTimes(2);
        expect(outcome).toEqual({ kind: 'failed', error: busy });
    });

    it('maps a failure of the request without retrying', async () => {
        const send = vi.fn().mockRejectedValue(new NetworkError());
        const outcome = await submitPurchase({ body: BODY, key: 'k', email: EMAIL, send, wait: vi.fn() });
        expect(send).toHaveBeenCalledTimes(1);
        expect(outcome.kind).toBe('failed');
    });
});

describe('classifyPurchaseError', () => {
    it('names an expired reservation with its folio, whoever shows it', () => {
        expect(classifyPurchaseError(problem(409, 'PURCHASE_EXPIRED', { folio: 'SLK-X' }))).toEqual({
            kind: 'expired',
            folio: 'SLK-X',
        });
    });

    it('treats an expired reservation without a folio as a plain failure', () => {
        const error = problem(409, 'PURCHASE_EXPIRED');
        expect(classifyPurchaseError(error)).toEqual({ kind: 'failed', error });
    });
});

describe('retryOnceWhenInUse', () => {
    it('returns the first answer when the key is free', async () => {
        const attempt = vi.fn().mockResolvedValue({ kind: 'declined' });
        await expect(retryOnceWhenInUse(attempt, vi.fn())).resolves.toEqual({ kind: 'declined' });
        expect(attempt).toHaveBeenCalledTimes(1);
    });

    it('waits the advertised time and asks once more', async () => {
        const attempt = vi
            .fn()
            .mockResolvedValueOnce({ kind: 'retry-in-use', delaySeconds: 4 })
            .mockResolvedValueOnce({ kind: 'capacity' });
        const wait = vi.fn().mockResolvedValue(undefined);
        await expect(retryOnceWhenInUse(attempt, wait)).resolves.toEqual({ kind: 'capacity' });
        expect(wait).toHaveBeenCalledWith(4000);
    });

    it('reports a second conflict as a failure', async () => {
        const attempt = vi.fn().mockResolvedValue({ kind: 'retry-in-use', delaySeconds: 1 });
        const outcome = await retryOnceWhenInUse(attempt, vi.fn().mockResolvedValue(undefined));
        expect(outcome).toMatchObject({ kind: 'failed', error: { code: 'IDEMPOTENCY_KEY_IN_USE' } });
    });
});
