import { createHash } from 'node:crypto';

export interface RequestHashInput {
    /** `web` or `pos:<cashierId>`. */
    scope: string;
    tripId: string;
    items: readonly { tierCode: string; quantity: number }[];
    buyer?: { name: string; email: string } | null;
    paymentToken: string;
}

/**
 * SHA-256 (lowercase hex) of the canonical JSON of a purchase request. Two requests that mean the same
 * purchase hash equally: items are sorted by tier code, the email is trimmed and lowercased, the name is
 * trimmed and an absent buyer is `null`. Keys are written in a fixed order so the JSON is stable.
 */
export function computeRequestHash(input: RequestHashInput): string {
    const canonical = {
        scope: input.scope,
        tripId: input.tripId,
        items: [...input.items]
            .sort((left, right) => compareCodes(left.tierCode, right.tierCode))
            .map((item) => ({ tierCode: item.tierCode, quantity: item.quantity })),
        buyer: input.buyer ? { name: input.buyer.name.trim(), email: normalizeEmail(input.buyer.email) } : null,
        paymentToken: input.paymentToken,
    };
    return createHash('sha256').update(JSON.stringify(canonical)).digest('hex');
}

export function normalizeEmail(email: string): string {
    return email.trim().toLowerCase();
}

/** Code-point order, independent of the runtime locale. */
function compareCodes(left: string, right: string): number {
    if (left === right) {
        return 0;
    }
    return left < right ? -1 : 1;
}
