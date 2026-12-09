import { describe, expect, it } from 'vitest';
import { ApiError, NetworkError } from '../api/client';
import type { Purchase, PurchaseStatus } from '../api/types';
import { POLL_INTERVAL_MS, MAX_POLL_CHECKS, pollPurchase, pollUntilSettled, type PollOutcome } from './poll-purchase';

function purchase(status: PurchaseStatus): Purchase {
    return {
        folio: 'SLK-AAAA-BBBB-CCCC',
        status,
        channel: 'WEB',
        trip: { id: 't1', origin: 'A', destination: 'B', departureAt: '2030-01-01T10:00:00.000Z' },
        items: [],
        totalCents: 0,
        currency: 'MXN',
        buyer: null,
        createdAt: '2030-01-01T09:00:00.000Z',
        confirmedAt: null,
        expiresAt: '2030-01-01T09:10:00.000Z',
    };
}

type Step = Purchase | Error;

/** Lookup that answers the scripted steps in order and records every call. */
function scripted(steps: Step[]) {
    const calls: { folio: string; email: string }[] = [];
    const lookup = (body: { folio: string; email: string }): Promise<Purchase> => {
        calls.push(body);
        const step = steps[calls.length - 1] ?? purchase('PENDING_PAYMENT');
        return step instanceof Error ? Promise.reject(step) : Promise.resolve(step);
    };
    return { lookup, calls };
}

function fakeWait() {
    const waits: number[] = [];
    const wait = (milliseconds: number): Promise<void> => {
        waits.push(milliseconds);
        return Promise.resolve();
    };
    return { wait, waits };
}

const pending = (): Step => purchase('PENDING_PAYMENT');
const base = { folio: 'SLK-AAAA-BBBB-CCCC', email: 'ana@example.com' };

async function run(steps: Step[], signal?: AbortSignal) {
    const { lookup, calls } = scripted(steps);
    const { wait, waits } = fakeWait();
    const progress: number[] = [];
    const outcome: PollOutcome = await pollPurchase({
        ...base,
        lookup,
        wait,
        signal,
        onProgress: (check) => progress.push(check),
    });
    return { outcome, calls, waits, progress };
}

describe('pollPurchase', () => {
    it('follows the policy: a check every 5 seconds, at most 6', () => {
        expect(POLL_INTERVAL_MS).toBe(5000);
        expect(MAX_POLL_CHECKS).toBe(6);
    });

    it('resolves on the first check and waits 5 seconds before it', async () => {
        const { outcome, calls, waits } = await run([purchase('CONFIRMED')]);
        expect(outcome).toEqual({ kind: 'confirmed', purchase: purchase('CONFIRMED') });
        expect(calls).toEqual([base]);
        expect(waits).toEqual([5000]);
    });

    it('resolves on the third check', async () => {
        const { outcome, calls, waits } = await run([pending(), pending(), purchase('CONFIRMED')]);
        expect(outcome.kind).toBe('confirmed');
        expect(calls).toHaveLength(3);
        expect(waits).toEqual([5000, 5000, 5000]);
    });

    it('resolves on the sixth check', async () => {
        const steps = [pending(), pending(), pending(), pending(), pending(), purchase('CONFIRMED')];
        const { outcome, calls } = await run(steps);
        expect(outcome.kind).toBe('confirmed');
        expect(calls).toHaveLength(6);
    });

    it('maps PAYMENT_FAILED and EXPIRED to their own outcomes', async () => {
        expect((await run([purchase('PAYMENT_FAILED')])).outcome.kind).toBe('failed');
        expect((await run([pending(), purchase('EXPIRED')])).outcome.kind).toBe('expired');
    });

    it('gives up after exactly 6 lookups and 6 waits of 5000 ms', async () => {
        const { outcome, calls, waits, progress } = await run([]);
        expect(outcome.kind).toBe('gave-up');
        expect(calls).toHaveLength(6);
        expect(waits).toEqual([5000, 5000, 5000, 5000, 5000, 5000]);
        expect(progress).toEqual([1, 2, 3, 4, 5, 6]);
    });

    it('never sends more than 6 requests even when every answer is an error', async () => {
        const failing = Array.from({ length: 10 }, () => new NetworkError());
        const { outcome, calls } = await run(failing);
        expect(outcome.kind).toBe('gave-up');
        expect(calls).toHaveLength(6);
    });

    it('keeps polling after a transient error and resolves', async () => {
        const server = new ApiError({ status: 500, code: 'INTERNAL_ERROR' });
        const { outcome, calls } = await run([new NetworkError(), server, purchase('CONFIRMED')]);
        expect(outcome.kind).toBe('confirmed');
        expect(calls).toHaveLength(3);
    });

    it('treats an unexpected 404 as a transient error', async () => {
        const notFound = new ApiError({ status: 404, code: 'PURCHASE_NOT_FOUND' });
        const { outcome, calls } = await run([notFound, purchase('CONFIRMED')]);
        expect(outcome.kind).toBe('confirmed');
        expect(calls).toHaveLength(2);
    });

    it('gives up when the last check is an error', async () => {
        const steps = [pending(), pending(), pending(), pending(), pending(), new NetworkError()];
        const { outcome, calls } = await run(steps);
        expect(outcome.kind).toBe('gave-up');
        expect(calls).toHaveLength(6);
    });

    it('stops on 429 and reports the advertised wait', async () => {
        const limited = new ApiError({ status: 429, code: 'RATE_LIMITED', retryAfterSeconds: 12 });
        const { outcome, calls } = await run([pending(), limited, purchase('CONFIRMED')]);
        expect(outcome).toEqual({ kind: 'rate-limited', retryAfterSeconds: 12 });
        expect(calls).toHaveLength(2);
    });

    it('stops immediately when already aborted', async () => {
        const controller = new AbortController();
        controller.abort();
        const { outcome, calls } = await run([purchase('CONFIRMED')], controller.signal);
        expect(outcome.kind).toBe('aborted');
        expect(calls).toHaveLength(0);
    });

    it('stops when aborted during a wait, without another request', async () => {
        const controller = new AbortController();
        const { lookup, calls } = scripted([]);
        let waitCount = 0;
        const wait = (): Promise<void> => {
            waitCount += 1;
            if (waitCount === 3) {
                controller.abort();
            }
            return Promise.resolve();
        };
        const outcome = await pollPurchase({ ...base, lookup, wait, signal: controller.signal });
        expect(outcome.kind).toBe('aborted');
        expect(calls).toHaveLength(2);
    });

    it('reports an abort raised by the lookup itself as aborted', async () => {
        const controller = new AbortController();
        const lookup = (): Promise<Purchase> => {
            controller.abort();
            return Promise.reject(new DOMException('aborted', 'AbortError'));
        };
        const outcome = await pollPurchase({
            ...base,
            lookup,
            wait: () => Promise.resolve(),
            signal: controller.signal,
        });
        expect(outcome.kind).toBe('aborted');
    });

    it('passes the abort signal to the lookup and the wait', async () => {
        const controller = new AbortController();
        const seen: (AbortSignal | undefined)[] = [];
        const lookup = (_body: unknown, signal?: AbortSignal): Promise<Purchase> => {
            seen.push(signal);
            return Promise.resolve(purchase('CONFIRMED'));
        };
        await pollPurchase({ ...base, lookup, wait: () => Promise.resolve(), signal: controller.signal });
        expect(seen).toEqual([controller.signal]);
    });
});

describe('pollUntilSettled', () => {
    const wait = (): Promise<void> => Promise.resolve();

    it('polls whatever read it is given, with the abort signal', async () => {
        const controller = new AbortController();
        const seen: (AbortSignal | undefined)[] = [];
        const outcome = await pollUntilSettled({
            fetchPurchase: (signal) => {
                seen.push(signal);
                return Promise.resolve(purchase('CONFIRMED'));
            },
            wait,
            signal: controller.signal,
        });
        expect(outcome).toEqual({ kind: 'confirmed', purchase: purchase('CONFIRMED') });
        expect(seen).toEqual([controller.signal]);
    });

    it('rethrows an error the caller declared fatal instead of skipping the tick', async () => {
        const fatal = new ApiError({ status: 401, code: 'POS_KEY_INVALID' });
        let reads = 0;
        const polling = pollUntilSettled({
            fetchPurchase: () => {
                reads += 1;
                return Promise.reject(fatal);
            },
            wait,
            isFatal: (error) => error === fatal,
        });
        await expect(polling).rejects.toBe(fatal);
        expect(reads).toBe(1);
    });

    it('still skips the ticks of errors that are not fatal', async () => {
        const outcome = await pollUntilSettled({
            fetchPurchase: () => Promise.reject(new NetworkError()),
            wait,
            isFatal: () => false,
        });
        expect(outcome).toEqual({ kind: 'gave-up' });
    });
});
