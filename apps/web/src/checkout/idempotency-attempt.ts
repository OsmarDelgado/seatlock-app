import type { CreatePurchaseBody } from '../api/types';
import type { Quantities } from './cart';

/** One checkout attempt: the Idempotency-Key and the fingerprint of the payload it was created for. */
export interface IdempotencyAttempt {
    key: string;
    fingerprint: string;
}

export interface CheckoutDraft {
    tripId: string;
    quantities: Quantities;
    name: string;
    email: string;
    paymentToken: string;
}

export function toCreatePurchaseBody(draft: CheckoutDraft): CreatePurchaseBody {
    return {
        tripId: draft.tripId,
        items: Object.entries(draft.quantities)
            .filter(([, quantity]) => quantity > 0)
            .map(([tierCode, quantity]) => ({ tierCode, quantity }))
            .sort((a, b) => a.tierCode.localeCompare(b.tierCode)),
        buyer: { name: draft.name.trim(), email: draft.email.trim() },
        payment: { token: draft.paymentToken },
    };
}

/**
 * Canonical text of everything the API hashes for idempotency: the same payload always gives the same
 * fingerprint (items in any order, email in any case), a different payload never does.
 */
export function fingerprintOf(body: CreatePurchaseBody): string {
    const items = [...body.items].sort((a, b) => a.tierCode.localeCompare(b.tierCode));
    return JSON.stringify({
        tripId: body.tripId,
        items: items.map(({ tierCode, quantity }) => [tierCode, quantity]),
        buyer: [body.buyer.name.trim(), body.buyer.email.trim().toLowerCase()],
        token: body.payment.token,
    });
}

/**
 * A retry of an identical payload keeps its key, so a lost answer becomes a safe replay. Any change of
 * payload gets a brand-new key: the API answers 422 when a key is reused for a different request.
 */
export function keyForAttempt(
    previous: IdempotencyAttempt | undefined,
    body: CreatePurchaseBody,
    newKey: () => string,
): IdempotencyAttempt {
    const fingerprint = fingerprintOf(body);
    if (previous?.fingerprint === fingerprint) {
        return previous;
    }
    return { key: newKey(), fingerprint };
}
