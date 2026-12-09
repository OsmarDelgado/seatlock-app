import { ApiError } from '../api/client';
import type { LookupPurchaseBody, Purchase } from '../api/types';

/** CLAUDE.md section 5: poll every 5 s for up to 30 s, which is 6 requests (the lookup limit is 10 a minute). */
export const POLL_INTERVAL_MS = 5000;
export const MAX_POLL_CHECKS = 6;

/** How a polled purchase ended. `gave-up` means the payment is still unresolved after the last check. */
export type PollOutcome =
    | { kind: 'confirmed'; purchase: Purchase }
    | { kind: 'failed'; purchase: Purchase }
    | { kind: 'expired'; purchase: Purchase }
    | { kind: 'gave-up' }
    | { kind: 'rate-limited'; retryAfterSeconds: number | undefined }
    | { kind: 'aborted' };

interface PollArgs {
    folio: string;
    email: string;
    lookup: (body: LookupPurchaseBody, signal?: AbortSignal) => Promise<Purchase>;
    /** Resolves after the given milliseconds. Injected so tests never wait for real. */
    wait: (milliseconds: number, signal?: AbortSignal) => Promise<void>;
    signal?: AbortSignal;
    /** Called with the 1-based number of the check that is about to run (after its wait). */
    onProgress?: (check: number) => void;
}

/** The outcome of a purchase that left PENDING_PAYMENT, or undefined while it is still pending. */
export function settledOutcome(purchase: Purchase): PollOutcome | undefined {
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

type Check = { kind: 'pending' } | { kind: 'error' } | PollOutcome;

async function checkOnce({ folio, email, lookup, signal }: PollArgs): Promise<Check> {
    try {
        const purchase = await lookup({ folio, email }, signal);
        return settledOutcome(purchase) ?? { kind: 'pending' };
    } catch (error) {
        if (signal?.aborted === true || isAbortError(error)) {
            return { kind: 'aborted' };
        }
        if (error instanceof ApiError && error.status === 429) {
            return { kind: 'rate-limited', retryAfterSeconds: error.retryAfterSeconds };
        }
        // Network failures, 5xx and even an unexpected 404 only skip this tick.
        return { kind: 'error' };
    }
}

/**
 * Polls `POST /purchases/lookup` until the purchase leaves PENDING_PAYMENT. The first check runs after one
 * interval; at most MAX_POLL_CHECKS requests are sent. Aborting stops it before the next request.
 */
export async function pollPurchase(args: PollArgs): Promise<PollOutcome> {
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
