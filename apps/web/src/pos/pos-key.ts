import { ApiError, getPosPurchase } from '../api/client';
import type { PosPurchase } from '../api/types';

/**
 * A folio that is well formed (`SLK-` and three groups of Crockford Base32, where `0` is valid) but that no
 * purchase can have, so the API's answer to reading it tells whether the key works without a dedicated endpoint:
 * 404 PURCHASE_NOT_FOUND means the key authenticated, 401 and 403 mean it did not. The key is always sent in
 * the `X-POS-Key` header; the folio is not a secret.
 */
export const VERIFICATION_FOLIO = 'SLK-0000-0000-0000';

const KEY_REJECTION_CODES: ReadonlySet<string> = new Set(['POS_KEY_REQUIRED', 'POS_KEY_INVALID', 'CASHIER_INACTIVE']);

/** True when the API refused the cashier key itself (unknown, missing or belonging to an inactive cashier). */
export function isKeyRejection(error: unknown): error is ApiError {
    return (
        error instanceof ApiError &&
        (error.status === 401 || error.status === 403) &&
        error.code !== undefined &&
        KEY_REJECTION_CODES.has(error.code)
    );
}

export type KeyVerification = { kind: 'valid' } | { kind: 'rejected'; error: unknown };

type ReadSale = (folio: string, posKey: string, signal?: AbortSignal) => Promise<PosPurchase>;

/**
 * Checks a cashier key by reading the folio that cannot exist. `rejected` carries the error to describe: a
 * refused key, or any failure that leaves the key unverified (rate limit, server error, no network).
 */
export async function verifyPosKey(
    posKey: string,
    signal?: AbortSignal,
    readSale: ReadSale = getPosPurchase,
): Promise<KeyVerification> {
    try {
        await readSale(VERIFICATION_FOLIO, posKey, signal);
        return { kind: 'valid' };
    } catch (error) {
        if (error instanceof ApiError && error.status === 404 && error.code === 'PURCHASE_NOT_FOUND') {
            return { kind: 'valid' };
        }
        return { kind: 'rejected', error };
    }
}
