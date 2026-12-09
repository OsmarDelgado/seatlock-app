import { describe, expect, it, vi } from 'vitest';
import { ApiError, NetworkError } from '../api/client';
import type { CreatePosPurchaseBody, CreatePosPurchaseResult, PosPurchase } from '../api/types';
import { interpretPosError, interpretPosResult, submitPosSale } from './pos-purchase-attempt';

const PURCHASE = { folio: 'SLK-AAAA-BBBB-CCCC' } as PosPurchase;
const BODY = {} as CreatePosPurchaseBody;
const LOCATION = '/api/pos/purchases/SLK-AAAA-BBBB-CCCC';

function problem(status: number, code: string, extra: Partial<ConstructorParameters<typeof ApiError>[0]> = {}) {
    return new ApiError({ status, code, ...extra });
}

function result(status: 201 | 202, location: string | undefined = LOCATION): CreatePosPurchaseResult {
    return { status, purchase: PURCHASE, replayed: false, location };
}

describe('interpretPosResult', () => {
    it('turns a 201 into a confirmed sale', () => {
        expect(interpretPosResult(result(201))).toEqual({ kind: 'confirmed', purchase: PURCHASE });
    });

    it('turns a 202 into a pending sale polled at the Location path, relative to the API prefix', () => {
        expect(interpretPosResult(result(202))).toEqual({
            kind: 'pending',
            purchase: PURCHASE,
            pollPath: '/pos/purchases/SLK-AAAA-BBBB-CCCC',
        });
    });

    it('falls back to the folio path when the Location is missing', () => {
        expect(interpretPosResult(result(202, undefined))).toMatchObject({
            kind: 'pending',
            pollPath: '/pos/purchases/SLK-AAAA-BBBB-CCCC',
        });
    });
});

describe('interpretPosError', () => {
    it.each([problem(401, 'POS_KEY_REQUIRED'), problem(401, 'POS_KEY_INVALID'), problem(403, 'CASHIER_INACTIVE')])(
        'sends %s back to the key step',
        (error) => {
            expect(interpretPosError(error)).toEqual({ kind: 'key-rejected', error });
        },
    );

    it('keeps a declined payment on the sale', () => {
        expect(interpretPosError(problem(402, 'PAYMENT_DECLINED', { folio: 'SLK-X' }))).toEqual({ kind: 'declined' });
    });

    it('asks for fresh availability when capacity ran out', () => {
        expect(interpretPosError(problem(409, 'INSUFFICIENT_CAPACITY'))).toEqual({ kind: 'capacity' });
    });

    it('reports an expired reservation with its folio', () => {
        expect(interpretPosError(problem(409, 'PURCHASE_EXPIRED', { folio: 'SLK-X' }))).toEqual({
            kind: 'expired',
            folio: 'SLK-X',
        });
    });

    it('waits the advertised time when the key is in use', () => {
        expect(interpretPosError(problem(409, 'IDEMPOTENCY_KEY_IN_USE', { retryAfterSeconds: 3 }))).toEqual({
            kind: 'retry-in-use',
            delaySeconds: 3,
        });
    });

    it.each([
        problem(400, 'VALIDATION_ERROR'),
        problem(404, 'TRIP_NOT_FOUND'),
        problem(409, 'TRIP_NOT_ON_SALE'),
        problem(422, 'IDEMPOTENCY_KEY_REUSED'),
        problem(429, 'RATE_LIMITED', { retryAfterSeconds: 5 }),
        problem(500, 'INTERNAL_ERROR'),
        new NetworkError(),
    ])('reports %s as a failure to show', (error) => {
        expect(interpretPosError(error)).toEqual({ kind: 'failed', error });
    });
});

describe('submitPosSale', () => {
    it('sends the body with the idempotency key and interprets the answer', async () => {
        const send = vi.fn().mockResolvedValue(result(201));
        const outcome = await submitPosSale({ body: BODY, key: 'k', send, wait: vi.fn() });
        expect(send).toHaveBeenCalledWith(BODY, 'k');
        expect(outcome).toEqual({ kind: 'confirmed', purchase: PURCHASE });
    });

    it('retries once with the same key after waiting when the key is in use', async () => {
        const send = vi
            .fn()
            .mockRejectedValueOnce(problem(409, 'IDEMPOTENCY_KEY_IN_USE', { retryAfterSeconds: 2 }))
            .mockResolvedValueOnce(result(202));
        const wait = vi.fn().mockResolvedValue(undefined);
        const outcome = await submitPosSale({ body: BODY, key: 'k', send, wait });
        expect(wait).toHaveBeenCalledWith(2000);
        expect(send.mock.calls).toEqual([
            [BODY, 'k'],
            [BODY, 'k'],
        ]);
        expect(outcome.kind).toBe('pending');
    });

    it('gives up after a single retry', async () => {
        const busy = problem(409, 'IDEMPOTENCY_KEY_IN_USE');
        const send = vi.fn().mockRejectedValue(busy);
        const outcome = await submitPosSale({ body: BODY, key: 'k', send, wait: vi.fn().mockResolvedValue(undefined) });
        expect(send).toHaveBeenCalledTimes(2);
        expect(outcome).toEqual({ kind: 'failed', error: busy });
    });

    it('does not retry a rejected key or a network failure', async () => {
        const rejected = problem(401, 'POS_KEY_INVALID');
        const send = vi.fn().mockRejectedValue(rejected);
        expect(await submitPosSale({ body: BODY, key: 'k', send, wait: vi.fn() })).toEqual({
            kind: 'key-rejected',
            error: rejected,
        });
        expect(send).toHaveBeenCalledTimes(1);
    });
});
