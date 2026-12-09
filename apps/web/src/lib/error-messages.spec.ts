import { describe, expect, it } from 'vitest';
import { ApiError, NetworkError } from '../api/client';
import { describeError } from './error-messages';

function apiError(status: number, code: string, extra: { retryAfterSeconds?: number; detail?: string } = {}) {
    return new ApiError({ status, code, requestId: 'req-1', ...extra });
}

describe('describeError', () => {
    it('maps known codes to copy and retry hints', () => {
        expect(describeError(apiError(404, 'TRIP_NOT_FOUND'))).toEqual({
            message: 'We could not find that trip. It may have been removed.',
            retryable: false,
        });
        expect(describeError(apiError(409, 'INSUFFICIENT_CAPACITY')).retryable).toBe(false);
        expect(describeError(apiError(402, 'PAYMENT_DECLINED')).message).toMatch(/declined/i);
    });

    it('marks transient failures as retryable', () => {
        expect(describeError(apiError(500, 'INTERNAL_ERROR')).retryable).toBe(true);
        expect(describeError(apiError(429, 'RATE_LIMITED')).retryable).toBe(true);
        expect(describeError(apiError(409, 'IDEMPOTENCY_KEY_IN_USE')).retryable).toBe(true);
    });

    it('mentions the wait when the API says how long', () => {
        const { message } = describeError(apiError(429, 'RATE_LIMITED', { retryAfterSeconds: 12 }));
        expect(message).toContain('12 seconds');
    });

    it('describes a network failure', () => {
        const described = describeError(new NetworkError());
        expect(described.retryable).toBe(true);
        expect(described.message).toMatch(/connection/i);
    });

    it('never shows the raw detail of an unknown code', () => {
        const described = describeError(apiError(418, 'SOMETHING_NEW', { detail: 'select * from secrets' }));
        expect(described.message).not.toContain('secrets');
        expect(described.message).toMatch(/something went wrong/i);
    });

    it('falls back for non-API errors', () => {
        expect(describeError(new Error('boom')).message).toMatch(/something went wrong/i);
    });

    it('falls back by HTTP status when the body was not a problem document', () => {
        expect(describeError(new ApiError({ status: 502 })).retryable).toBe(true);
    });
});
