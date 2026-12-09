import { describe, expect, it, vi } from 'vitest';
import { ApiError, NetworkError } from '../api/client';
import { describeError } from '../lib/error-messages';
import { VERIFICATION_FOLIO, isKeyRejection, verifyPosKey } from './pos-key';

const KEY = 'secret-cashier-key-0001';

function problem(status: number, code?: string) {
    return new ApiError({ status, code });
}

describe('VERIFICATION_FOLIO', () => {
    it('is a well-formed folio over the Crockford alphabet, so the API answers 404 and not 400', () => {
        expect(VERIFICATION_FOLIO).toMatch(/^SLK-[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}$/);
    });
});

describe('isKeyRejection', () => {
    it.each([
        [401, 'POS_KEY_REQUIRED'],
        [401, 'POS_KEY_INVALID'],
        [403, 'CASHIER_INACTIVE'],
    ])('recognises %s %s', (status, code) => {
        expect(isKeyRejection(problem(status, code))).toBe(true);
    });

    it.each([
        problem(404, 'PURCHASE_NOT_FOUND'),
        problem(429, 'RATE_LIMITED'),
        problem(500, 'INTERNAL_ERROR'),
        problem(401),
        new NetworkError(),
        new Error('boom'),
    ])('ignores %s', (error) => {
        expect(isKeyRejection(error)).toBe(false);
    });
});

describe('verifyPosKey', () => {
    it('reads the folio that cannot exist, with the key it was given', async () => {
        const read = vi.fn().mockRejectedValue(problem(404, 'PURCHASE_NOT_FOUND'));
        const controller = new AbortController();
        await verifyPosKey(KEY, controller.signal, read);
        expect(read).toHaveBeenCalledWith(VERIFICATION_FOLIO, KEY, controller.signal);
    });

    it('accepts the key when the API answers that the folio does not exist', async () => {
        const read = vi.fn().mockRejectedValue(problem(404, 'PURCHASE_NOT_FOUND'));
        await expect(verifyPosKey(KEY, undefined, read)).resolves.toEqual({ kind: 'valid' });
    });

    it('accepts the key if the probe folio ever resolves', async () => {
        const read = vi.fn().mockResolvedValue({});
        await expect(verifyPosKey(KEY, undefined, read)).resolves.toEqual({ kind: 'valid' });
    });

    it.each([
        [problem(401, 'POS_KEY_REQUIRED'), 'That cashier key is not valid.'],
        [problem(401, 'POS_KEY_INVALID'), 'That cashier key is not valid.'],
        [problem(403, 'CASHIER_INACTIVE'), 'This cashier account is inactive.'],
    ])('rejects %s with the copy to show', async (error, message) => {
        const read = vi.fn().mockRejectedValue(error);
        const result = await verifyPosKey(KEY, undefined, read);
        expect(result).toEqual({ kind: 'rejected', error });
        expect(describeError(error).message).toBe(message);
    });

    it.each([problem(429, 'RATE_LIMITED'), problem(500, 'INTERNAL_ERROR'), problem(404), new NetworkError()])(
        'reports %s as a failure that can be retried, not as a valid key',
        async (error) => {
            const read = vi.fn().mockRejectedValue(error);
            const result = await verifyPosKey(KEY, undefined, read);
            expect(result).toEqual({ kind: 'rejected', error });
            expect(describeError(error).retryable).toBe(true);
        },
    );

    it('never puts the key in the result', async () => {
        const read = vi.fn().mockRejectedValue(new NetworkError());
        expect(JSON.stringify(await verifyPosKey(KEY, undefined, read))).not.toContain(KEY);
    });
});
