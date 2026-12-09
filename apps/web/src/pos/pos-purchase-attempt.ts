import type { ApiError } from '../api/client';
import type { CreatePosPurchaseBody, CreatePosPurchaseResult, PosPurchase } from '../api/types';
import { classifyPurchaseError, retryOnceWhenInUse, type InUseRetry } from '../checkout/purchase-attempt';
import { isKeyRejection } from './pos-key';
import { pollPathFor } from './pos-poll';

/** What the cashier screen does next. Every API answer to POST /pos/purchases maps to exactly one of these. */
export type PosSaleOutcome =
    | { kind: 'confirmed'; purchase: PosPurchase }
    /** `pollPath` is relative to the API prefix. */
    | { kind: 'pending'; purchase: PosPurchase; pollPath: string }
    | { kind: 'expired'; folio: string }
    | { kind: 'declined' }
    | { kind: 'capacity' }
    | { kind: 'key-rejected'; error: ApiError }
    | { kind: 'failed'; error: unknown };

export function interpretPosResult(result: CreatePosPurchaseResult): PosSaleOutcome {
    if (result.status === 201) {
        return { kind: 'confirmed', purchase: result.purchase };
    }
    return {
        kind: 'pending',
        purchase: result.purchase,
        pollPath: pollPathFor(result.purchase.folio, result.location),
    };
}

export function interpretPosError(error: unknown): PosSaleOutcome | InUseRetry {
    if (isKeyRejection(error)) {
        return { kind: 'key-rejected', error };
    }
    return classifyPurchaseError(error);
}

interface SubmitPosSaleArgs {
    body: CreatePosPurchaseBody;
    /** The Idempotency-Key of this attempt. The cashier key stays inside `send`. */
    key: string;
    send: (body: CreatePosPurchaseBody, key: string) => Promise<CreatePosPurchaseResult>;
    /** Resolves after the given milliseconds. */
    wait: (milliseconds: number) => Promise<void>;
}

async function attemptOnce({ body, key, send }: SubmitPosSaleArgs): Promise<PosSaleOutcome | InUseRetry> {
    try {
        return interpretPosResult(await send(body, key));
    } catch (error) {
        return interpretPosError(error);
    }
}

/** Sends the sale, retrying once when the key is in use. */
export function submitPosSale(args: SubmitPosSaleArgs): Promise<PosSaleOutcome> {
    return retryOnceWhenInUse(() => attemptOnce(args), args.wait);
}
