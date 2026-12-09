import { ApiError } from '../api/client';
import type { LookupPurchaseBody, Purchase } from '../api/types';

/** CLAUDE.md section 5: poll every 5 s for up to 30 s, which is 6 requests (the lookup limit is 10 a minute). */
export const POLL_INTERVAL_MS = 5000;
export const MAX_POLL_CHECKS = 6;

/** How a polled purchase ended. `gave-up` means the payment is still unresolved after the last check. */
export type PollOutcome<P extends Purchase = Purchase> =
    | { kind: 'confirmed'; purchase: P }
    | { kind: 'failed'; purchase: P }
    | { kind: 'expired'; purchase: P }
    | { kind: 'gave-up' }
    | { kind: 'rate-limited'; retryAfterSeconds: number | undefined }
    | { kind: 'aborted' };

interface PollUntilSettledArgs<P extends Purchase> {
    /** Reads the purchase once; the channel decides how (web lookup, POS read). */
    fetchPurchase: (signal?: AbortSignal) => Promise<P>;
    /** Resolves after the given milliseconds. Injected so tests never wait for real. */
    wait: (milliseconds: number, signal?: AbortSignal) => Promise<void>;
    signal?: AbortSignal;
    /** Called with the 1-based number of the check that is about to run (after its wait). */
    onProgress?: (check: number) => void;
    /** Errors that make polling pointless (a rejected cashier key): they are rethrown instead of skipping the tick. */
    isFatal?: (error: unknown) => boolean;
}

interface PollArgs {
    folio: string;
    email: string;
    lookup: (body: LookupPurchaseBody, signal?: AbortSignal) => Promise<Purchase>;
    wait: PollUntilSettledArgs<Purchase>['wait'];
    signal?: AbortSignal;
    onProgress?: (check: number) => void;
}

/** The outcome of a purchase that left PENDING_PAYMENT, or undefined while it is still pending. */
export function settledOutcome<P extends Purchase>(purchase: P): PollOutcome<P> | undefined {
    switch (purchase.status) {
        case 'CONFIRMED':
            return { kind: 'confirmed', purchase };
        case 'PAYMENT_FAILED':
            return { kind: 'failed', purchase };
        case 'EXPIRED':
            return { kind: 'expired', purchase };
        case 'PENDING_PAYMENT':
            return undefined;
    }
}

function isAbortError(error: unknown): boolean {
    return error instanceof DOMException && error.name === 'AbortError';
}

type Check<P extends Purchase> = { kind: 'pending' } | { kind: 'error' } | PollOutcome<P>;

async function checkOnce<P extends Purchase>({
    fetchPurchase,
    signal,
    isFatal,
}: PollUntilSettledArgs<P>): Promise<Check<P>> {
    try {
        const purchase = await fetchPurchase(signal);
        return settledOutcome(purchase) ?? { kind: 'pending' };
    } catch (error) {
        if (signal?.aborted === true || isAbortError(error)) {
            return { kind: 'aborted' };
        }
        if (isFatal?.(error) === true) {
            throw error;
        }
        if (error instanceof ApiError && error.status === 429) {
            return { kind: 'rate-limited', retryAfterSeconds: error.retryAfterSeconds };
        }
        // Network failures, 5xx and even an unexpected 404 only skip this tick.
        return { kind: 'error' };
    }
}

/**
 * Reads a purchase until it leaves PENDING_PAYMENT. The first check runs after one interval; at most
 * MAX_POLL_CHECKS reads are made. Aborting stops it before the next read.
 */
export async function pollUntilSettled<P extends Purchase>(args: PollUntilSettledArgs<P>): Promise<PollOutcome<P>> {
    for (let check = 1; check <= MAX_POLL_CHECKS; check += 1) {
        args.onProgress?.(check);
        await args.wait(POLL_INTERVAL_MS, args.signal);
        if (args.signal?.aborted === true) {
            return { kind: 'aborted' };
        }
        const result = await checkOnce(args);
        if (result.kind !== 'pending' && result.kind !== 'error') {
            return result;
        }
    }
    return { kind: 'gave-up' };
}

/** Polls `POST /purchases/lookup` (the web channel) with the shared policy. */
export function pollPurchase({ folio, email, lookup, ...rest }: PollArgs): Promise<PollOutcome> {
    return pollUntilSettled({ ...rest, fetchPurchase: (signal) => lookup({ folio, email }, signal) });
}
