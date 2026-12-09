import { describe, expect, it } from 'vitest';
import { ApiError, NetworkError } from '../api/client';
import type { PosPurchase, PurchaseStatus } from '../api/types';
import { MAX_POLL_CHECKS, POLL_INTERVAL_MS } from '../purchases/poll-purchase';
import { pollPathFor, pollPosPurchase, type PosPollOutcome } from './pos-poll';

const FOLIO = 'SLK-AAAA-BBBB-CCCC';
const PATH = `/pos/purchases/${FOLIO}`;
const KEY = 'secret-cashier-key-0001';

function sale(status: PurchaseStatus): PosPurchase {
    return { folio: FOLIO, status, channel: 'POS' } as PosPurchase;
}

type Step = PosPurchase | Error;

async function run(steps: Step[], signal?: AbortSignal) {
    const calls: { path: string; key: string }[] = [];
    const waits: number[] = [];
    const progress: number[] = [];
    const outcome: PosPollOutcome = await pollPosPurchase({
        path: PATH,
        key: KEY,
        fetchSale: (path, key) => {
            calls.push({ path, key });
            const step = steps[calls.length - 1] ?? sale('PENDING_PAYMENT');
            return step instanceof Error ? Promise.reject(step) : Promise.resolve(step);
        },
        wait: (milliseconds) => {
            waits.push(milliseconds);
            return Promise.resolve();
        },
        signal,
        onProgress: (check) => progress.push(check),
    });
    return { outcome, calls, waits, progress };
}

describe('pollPathFor', () => {
    it('uses the Location path of the API, relative to the API prefix', () => {
        expect(pollPathFor(FOLIO, `/api/pos/purchases/${FOLIO}`)).toBe(PATH);
    });

    it.each([
        undefined,
        '',
        `https://evil.example/api/pos/purchases/${FOLIO}`,
        `//evil.example/api/pos/purchases/${FOLIO}`,
        `/api/pos/purchases/../trips`,
        `/api/pos/purchases/${FOLIO}?x=1`,
        `/api/pos/purchases/${FOLIO}#x`,
        `/api/pos/purchases/a\\b`,
        `/api/trips/${FOLIO}`,
        `pos/purchases/${FOLIO}`,
    ])('falls back to the folio path for the Location %s', (location) => {
        expect(pollPathFor(FOLIO, location)).toBe(PATH);
    });
});

describe('pollPosPurchase', () => {
    it('follows the shared policy: a check every 5 seconds, at most 6', async () => {
        const { outcome, calls, waits, progress } = await run([]);
        expect(POLL_INTERVAL_MS).toBe(5000);
        expect(MAX_POLL_CHECKS).toBe(6);
        expect(outcome).toEqual({ kind: 'gave-up' });
        expect(calls).toHaveLength(6);
        expect(waits).toEqual([5000, 5000, 5000, 5000, 5000, 5000]);
        expect(progress).toEqual([1, 2, 3, 4, 5, 6]);
    });

    it('reads the polled path with the cashier key', async () => {
        const { calls } = await run([sale('CONFIRMED')]);
        expect(calls).toEqual([{ path: PATH, key: KEY }]);
    });

    it.each([
        ['CONFIRMED', 'confirmed'],
        ['PAYMENT_FAILED', 'failed'],
        ['EXPIRED', 'expired'],
    ] as const)('settles on %s as %s', async (status, kind) => {
        const { outcome } = await run([sale('PENDING_PAYMENT'), sale(status)]);
        expect(outcome).toEqual({ kind, purchase: sale(status) });
    });

    it('skips a tick on a transient error and goes on', async () => {
        const { outcome, calls } = await run([new NetworkError(), new ApiError({ status: 404 }), sale('CONFIRMED')]);
        expect(outcome.kind).toBe('confirmed');
        expect(calls).toHaveLength(3);
    });

    it('stops on 429 with the advertised wait', async () => {
        const limited = new ApiError({ status: 429, code: 'RATE_LIMITED', retryAfterSeconds: 9 });
        const { outcome } = await run([limited]);
        expect(outcome).toEqual({ kind: 'rate-limited', retryAfterSeconds: 9 });
    });

    it.each([
        new ApiError({ status: 401, code: 'POS_KEY_INVALID' }),
        new ApiError({ status: 403, code: 'CASHIER_INACTIVE' }),
    ])('stops at once when the key is rejected (%s)', async (error) => {
        const { outcome, calls } = await run([sale('PENDING_PAYMENT'), error, sale('CONFIRMED')]);
        expect(outcome).toEqual({ kind: 'key-rejected', error });
        expect(calls).toHaveLength(2);
    });

    it('stops without a request when already aborted', async () => {
        const controller = new AbortController();
        controller.abort();
        const { outcome, calls } = await run([sale('CONFIRMED')], controller.signal);
        expect(outcome).toEqual({ kind: 'aborted' });
        expect(calls).toHaveLength(0);
    });
});
