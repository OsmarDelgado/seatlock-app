import { ApiError } from '../api/client';
import type { CreatePurchaseBody, CreatePurchaseResult } from '../api/types';
import type { PurchaseResultState } from '../pages/purchase-result-state';

/** The API says another request still holds this Idempotency-Key: ask again after the advertised time. */
export interface InUseRetry {
    kind: 'retry-in-use';
    delaySeconds: number;
}

/** What a failed POST of a purchase means, whichever channel sent it. */
export type PurchaseErrorKind =
    | { kind: 'declined' }
    | { kind: 'capacity' }
    | InUseRetry
    | { kind: 'expired'; folio: string }
    | { kind: 'failed'; error: unknown };

/** What the checkout page does next. Every API answer to POST /purchases maps to exactly one of these. */
export type PurchaseAttemptOutcome =
    | { kind: 'navigate'; state: PurchaseResultState }
    | { kind: 'declined' }
    | { kind: 'capacity' }
    | InUseRetry
    | { kind: 'failed'; error: unknown };

/** What `submitPurchase` settles on: an in-use conflict has already been retried once by then. */
export type FinalPurchaseOutcome = Exclude<PurchaseAttemptOutcome, InUseRetry>;

const DEFAULT_IN_USE_DELAY_SECONDS = 1;

export function interpretPurchaseResult(result: CreatePurchaseResult, email: string): PurchaseAttemptOutcome {
    const outcome = result.status === 201 ? 'confirmed' : 'pending';
    return { kind: 'navigate', state: { outcome, purchase: result.purchase, email } };
}

/** The meaning of an API error to POST /purchases or POST /pos/purchases, before any screen decides what to show. */
export function classifyPurchaseError(error: unknown): PurchaseErrorKind {
    if (!(error instanceof ApiError)) {
        return { kind: 'failed', error };
    }
    switch (error.code) {
        case 'PAYMENT_DECLINED':
            return { kind: 'declined' };
        case 'INSUFFICIENT_CAPACITY':
            return { kind: 'capacity' };
        case 'IDEMPOTENCY_KEY_IN_USE':
            return { kind: 'retry-in-use', delaySeconds: error.retryAfterSeconds ?? DEFAULT_IN_USE_DELAY_SECONDS };
        case 'PURCHASE_EXPIRED':
            return error.folio === undefined ? { kind: 'failed', error } : { kind: 'expired', folio: error.folio };
        default:
            return { kind: 'failed', error };
    }
}

export function interpretPurchaseError(error: unknown, email: string): PurchaseAttemptOutcome {
    const classified = classifyPurchaseError(error);
    return classified.kind === 'expired'
        ? { kind: 'navigate', state: { outcome: 'expired', folio: classified.folio, email } }
        : classified;
}

/**
 * Runs `attempt`. When another request still holds the same key (409 IDEMPOTENCY_KEY_IN_USE) it waits the
 * advertised time and runs it once more; a second conflict is reported as a failure.
 */
export async function retryOnceWhenInUse<T extends { kind: string }>(
    attempt: () => Promise<T>,
    wait: (milliseconds: number) => Promise<void>,
): Promise<Exclude<T, InUseRetry> | { kind: 'failed'; error: unknown }> {
    const first = await attempt();
    if (!isInUse(first)) {
        return first as Exclude<T, InUseRetry>;
    }
    await wait(first.delaySeconds * 1000);
    const second = await attempt();
    if (isInUse(second)) {
        return { kind: 'failed', error: new ApiError({ status: 409, code: 'IDEMPOTENCY_KEY_IN_USE' }) };
    }
    return second as Exclude<T, InUseRetry>;
}

function isInUse(outcome: { kind: string }): outcome is InUseRetry {
    return outcome.kind === 'retry-in-use';
}

interface SubmitPurchaseArgs {
    body: CreatePurchaseBody;
    key: string;
    email: string;
    send: (body: CreatePurchaseBody, key: string) => Promise<CreatePurchaseResult>;
    /** Resolves after the given milliseconds. */
    wait: (milliseconds: number) => Promise<void>;
}

async function attemptOnce({ body, key, email, send }: SubmitPurchaseArgs): Promise<PurchaseAttemptOutcome> {
    try {
        return interpretPurchaseResult(await send(body, key), email);
    } catch (error) {
        return interpretPurchaseError(error, email);
    }
}

/** Sends the purchase, retrying once when the key is in use (see `retryOnceWhenInUse`). */
export function submitPurchase(args: SubmitPurchaseArgs): Promise<FinalPurchaseOutcome> {
    return retryOnceWhenInUse(() => attemptOnce(args), args.wait);
}
