import type { PosPurchase } from '../api/types';

/** How a sale that left the form ended; polling a pending one happens on the result screen. */
export type PosSaleResult =
    | { kind: 'confirmed'; purchase: PosPurchase }
    | { kind: 'pending'; purchase: PosPurchase; pollPath: string }
    | { kind: 'expired'; folio: string };

/**
 * Where the cashier is. The cashier key exists only inside the steps that need it, in memory: leaving them
 * (sign out, a rejected key) drops it together with every sale.
 */
export type PosSession =
    | { step: 'key'; /** Why the previous key stopped working, to be described to the cashier. */ rejection?: unknown }
    | { step: 'search'; posKey: string }
    | { step: 'sale'; posKey: string; tripId: string }
    | { step: 'result'; posKey: string; result: PosSaleResult };

export type PosAction =
    | { type: 'key-accepted'; posKey: string }
    | { type: 'trip-chosen'; tripId: string }
    | { type: 'trip-dismissed' }
    | { type: 'sale-finished'; result: PosSaleResult }
    | { type: 'new-sale' }
    | { type: 'key-rejected'; error: unknown }
    | { type: 'sign-out' };

export const INITIAL_POS_SESSION: PosSession = { step: 'key' };

/** Actions that do not apply to the current step are ignored, so a late event can never skip a step. */
export function posSessionReducer(session: PosSession, action: PosAction): PosSession {
    switch (action.type) {
        case 'sign-out':
            return INITIAL_POS_SESSION;
        case 'key-rejected':
            return session.step === 'key' ? session : { step: 'key', rejection: action.error };
        case 'key-accepted':
            return session.step === 'key' ? { step: 'search', posKey: action.posKey } : session;
        case 'trip-chosen':
            return session.step === 'search'
                ? { step: 'sale', posKey: session.posKey, tripId: action.tripId }
                : session;
        case 'trip-dismissed':
            return session.step === 'sale' ? { step: 'search', posKey: session.posKey } : session;
        case 'sale-finished':
            return session.step === 'sale'
                ? { step: 'result', posKey: session.posKey, result: action.result }
                : session;
        case 'new-sale':
            return session.step === 'result' ? { step: 'search', posKey: session.posKey } : session;
    }
}
