import { ApiError } from '../api/client';
import type { CreatePurchaseBody, CreatePurchaseResult } from '../api/types';
import type { PurchaseResultState } from '../pages/purchase-result-state';

/** What the checkout page does next. Every API answer to POST /purchases maps to exactly one of these. */
export type PurchaseAttemptOutcome =
    | { kind: 'navigate'; state: PurchaseResultState }
    | { kind: 'declined' }
    | { kind: 'capacity' }
    | { kind: 'retry-in-use'; delaySeconds: number }
    | { kind: 'failed'; error: unknown };

/** What `submitPurchase` settles on: an in-use conflict has already been retried once by then. */
export type FinalPurchaseOutcome = Exclude<PurchaseAttemptOutcome, { kind: 'retry-in-use' }>;

const DEFAULT_IN_USE_DELAY_SECONDS = 1;

export function interpretPurchaseResult(result: CreatePurchaseResult, email: string): PurchaseAttemptOutcome {
    const outcome = result.status === 201 ? 'confirmed' : 'pending';
    return { kind: 'navigate', state: { outcome, purchase: result.purchase, email } };
}

export function interpretPurchaseError(error: unknown, email: string): PurchaseAttemptOutcome {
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
            return error.folio === undefined
                ? { kind: 'failed', error }
                : { kind: 'navigate', state: { outcome: 'expired', folio: error.folio, email } };
        default:
            return { kind: 'failed', error };
    }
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

/**
 * Sends the purchase. When another request still holds the same key (409 IDEMPOTENCY_KEY_IN_USE) it waits
 * the advertised time and sends once more with the same key; a second conflict is reported as a failure.
 */
export async function submitPurchase(args: SubmitPurchaseArgs): Promise<FinalPurchaseOutcome> {
    const first = await attemptOnce(args);
    if (first.kind !== 'retry-in-use') {
        return first;
    }
    await args.wait(first.delaySeconds * 1000);
    const second = await attemptOnce(args);
    if (second.kind === 'retry-in-use') {
        return {
            kind: 'failed',
            error: new ApiError({ status: 409, code: 'IDEMPOTENCY_KEY_IN_USE' }),
        };
    }
    return second;
}
