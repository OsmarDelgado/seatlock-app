import { describe, expect, it } from 'vitest';
import { ApiError } from '../api/client';
import type { PosPurchase } from '../api/types';
import { INITIAL_POS_SESSION, posSessionReducer, type PosSession } from './pos-session';

const KEY = 'secret-cashier-key-0001';
const PURCHASE = { folio: 'SLK-AAAA-BBBB-CCCC' } as PosPurchase;

const searching: PosSession = { step: 'search', posKey: KEY };
const selling: PosSession = { step: 'sale', posKey: KEY, tripId: 'trip-1' };
const finished: PosSession = {
    step: 'result',
    posKey: KEY,
    result: { kind: 'confirmed', purchase: PURCHASE },
};

describe('posSessionReducer', () => {
    it('starts asking for the key', () => {
        expect(INITIAL_POS_SESSION).toEqual({ step: 'key' });
    });

    it('moves from the key to the trip search once the key is accepted', () => {
        expect(posSessionReducer(INITIAL_POS_SESSION, { type: 'key-accepted', posKey: KEY })).toEqual(searching);
    });

    it('moves from the search to the sale of the chosen trip', () => {
        expect(posSessionReducer(searching, { type: 'trip-chosen', tripId: 'trip-1' })).toEqual(selling);
    });

    it('goes back from the sale to the search, keeping the key', () => {
        expect(posSessionReducer(selling, { type: 'trip-dismissed' })).toEqual(searching);
    });

    it.each([
        [{ kind: 'confirmed', purchase: PURCHASE }],
        [{ kind: 'pending', purchase: PURCHASE, pollPath: '/pos/purchases/SLK-AAAA-BBBB-CCCC' }],
        [{ kind: 'expired', folio: 'SLK-AAAA-BBBB-CCCC' }],
    ] as const)('shows the result of a finished sale (%j)', (result) => {
        expect(posSessionReducer(selling, { type: 'sale-finished', result })).toEqual({
            step: 'result',
            posKey: KEY,
            result,
        });
    });

    it('starts a new sale from a result, keeping the key but nothing else', () => {
        expect(posSessionReducer(finished, { type: 'new-sale' })).toEqual(searching);
    });

    it('signs out from any step, dropping the key and every sale', () => {
        for (const session of [INITIAL_POS_SESSION, searching, selling, finished]) {
            const next = posSessionReducer(session, { type: 'sign-out' });
            expect(next).toEqual({ step: 'key' });
            expect(JSON.stringify(next)).not.toContain(KEY);
        }
    });

    it('returns to the key step with the reason when the key is rejected during a sale', () => {
        const error = new ApiError({ status: 401, code: 'POS_KEY_INVALID' });
        const next = posSessionReducer(selling, { type: 'key-rejected', error });
        expect(next).toEqual({ step: 'key', rejection: error });
        expect(JSON.stringify(next)).not.toContain(KEY);
    });

    it('also drops the sale when the key is rejected while a result is polled', () => {
        const error = new ApiError({ status: 403, code: 'CASHIER_INACTIVE' });
        expect(posSessionReducer(finished, { type: 'key-rejected', error })).toEqual({ step: 'key', rejection: error });
    });

    it('ignores an action that does not apply to the current step', () => {
        expect(posSessionReducer(INITIAL_POS_SESSION, { type: 'trip-chosen', tripId: 't' })).toBe(INITIAL_POS_SESSION);
        expect(posSessionReducer(searching, { type: 'new-sale' })).toBe(searching);
        expect(posSessionReducer(searching, { type: 'sale-finished', result: finished.result })).toBe(searching);
        expect(posSessionReducer(finished, { type: 'trip-chosen', tripId: 't' })).toBe(finished);
        expect(posSessionReducer(selling, { type: 'key-accepted', posKey: 'other' })).toBe(selling);
    });
});
