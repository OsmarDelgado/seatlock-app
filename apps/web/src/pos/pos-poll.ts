import { API_BASE, ApiError, getPosPurchaseAt } from '../api/client';
import type { PosPurchase } from '../api/types';
import { pollUntilSettled, type PollOutcome } from '../purchases/poll-purchase';
import { isKeyRejection } from './pos-key';

const POS_PURCHASES_PATH = '/pos/purchases/';

/** How a polled sale ended. A rejected key stops the polling: the cashier has to sign in again. */
export type PosPollOutcome = PollOutcome<PosPurchase> | { kind: 'key-rejected'; error: ApiError };

/** What a `Location` may contain to be followed: the POS purchases path of this API, nothing that leaves it. */
const SAFE_LOCATION = /^[A-Za-z0-9\-/]+$/;

/**
 * The path, relative to the API prefix, to poll for a sale that answered 202. It is the `Location` the API
 * sent when that is the POS purchases path of this API; anything else (missing, absolute, with dots, a query)
 * falls back to the folio path, so the cashier key can never be sent anywhere the API did not name.
 */
export function pollPathFor(folio: string, location: string | undefined): string {
    const prefix = `${API_BASE}${POS_PURCHASES_PATH}`;
    if (location?.startsWith(prefix) === true && location.length > prefix.length && SAFE_LOCATION.test(location)) {
        return location.slice(API_BASE.length);
    }
    return `${POS_PURCHASES_PATH}${encodeURIComponent(folio)}`;
}

interface PollPosPurchaseArgs {
    path: string;
    key: string;
    fetchSale?: (path: string, key: string, signal?: AbortSignal) => Promise<PosPurchase>;
    wait: (milliseconds: number, signal?: AbortSignal) => Promise<void>;
    signal?: AbortSignal;
    onProgress?: (check: number) => void;
}

/** Polls `GET` of a POS sale with the shared policy (every 5 s, at most 6 reads). */
export async function pollPosPurchase({
    path,
    key,
    fetchSale = getPosPurchaseAt,
    ...rest
}: PollPosPurchaseArgs): Promise<PosPollOutcome> {
    try {
        return await pollUntilSettled({
            ...rest,
            fetchPurchase: (signal) => fetchSale(path, key, signal),
            isFatal: isKeyRejection,
        });
    } catch (error) {
        if (isKeyRejection(error)) {
            return { kind: 'key-rejected', error };
        }
        throw error;
    }
}
