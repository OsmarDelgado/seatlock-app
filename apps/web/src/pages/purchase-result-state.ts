import type { Purchase } from '../api/types';

/**
 * What the checkout hands to the result page through router state. The email is kept only here (in memory
 * and in the history entry of this tab): the result page needs it to poll `POST /purchases/lookup`.
 */
export type PurchaseResultState =
    | { outcome: 'confirmed'; purchase: Purchase; email: string }
    | { outcome: 'pending'; purchase: Purchase; email: string }
    | { outcome: 'expired'; folio: string; email: string };

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null;
}

/** Router state is untyped at runtime (reload, manual navigation): accept only the shapes above. */
export function readResultState(state: unknown): PurchaseResultState | undefined {
    if (!isRecord(state) || typeof state.email !== 'string') {
        return undefined;
    }
    const { outcome, email } = state;
    if ((outcome === 'confirmed' || outcome === 'pending') && isRecord(state.purchase)) {
        return { outcome, purchase: state.purchase as unknown as Purchase, email };
    }
    if (outcome === 'expired' && typeof state.folio === 'string') {
        return { outcome, folio: state.folio, email };
    }
    return undefined;
}
