import { IDEMPOTENT_REPLAYED_HEADER, LOCATION_HEADER } from './purchases.constants.js';
import type { PurchaseRepresentation } from './purchase-representation.js';

/** What a successful purchase request answers: 201 confirmed, 202 payment outcome still unknown. */
export interface PurchaseOutcome {
    status: 201 | 202;
    /** True when the answer repeats an earlier request with the same Idempotency-Key. */
    replayed: boolean;
    purchase: PurchaseRepresentation;
    /** Where the purchase can be read back (POS only); becomes the `Location` header. */
    location?: string;
}

/**
 * Nest overwrites the status of a handler's return value with the one fixed by `@HttpCode`, and an
 * interceptor cannot change it. A web-standard `Response` is the adapter-agnostic way to answer with a
 * status that depends on the result (ADR-014), so the controller returns this.
 */
export function toHttpResponse(outcome: PurchaseOutcome): Response {
    const headers = new Headers({ 'Content-Type': 'application/json; charset=utf-8' });
    if (outcome.replayed) {
        headers.set(IDEMPOTENT_REPLAYED_HEADER, 'true');
    }
    if (outcome.location !== undefined) {
        headers.set(LOCATION_HEADER, outcome.location);
    }
    return new Response(JSON.stringify(outcome.purchase), { status: outcome.status, headers });
}
