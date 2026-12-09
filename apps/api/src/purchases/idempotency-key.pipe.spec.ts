import { describe, expect, it } from 'vitest';
import { DomainError } from '../common/domain-error.js';
import { IdempotencyKeyPipe } from './idempotency-key.pipe.js';

const KEY = '0b8f0c1e-5b1a-4a43-9f3a-6f2f5d2f9a10';

function codeOf(action: () => unknown): string | undefined {
    try {
        action();
    } catch (error) {
        return (error as DomainError).code;
    }
    return undefined;
}

describe('IdempotencyKeyPipe', () => {
    const pipe = new IdempotencyKeyPipe();

    it('passes a UUID through', () => {
        expect(pipe.transform(KEY)).toBe(KEY);
    });

    it('rejects a missing header with IDEMPOTENCY_KEY_REQUIRED', () => {
        expect(codeOf(() => pipe.transform(undefined))).toBe('IDEMPOTENCY_KEY_REQUIRED');
        expect(codeOf(() => pipe.transform(''))).toBe('IDEMPOTENCY_KEY_REQUIRED');
    });

    it('rejects a value that is not a UUID with VALIDATION_ERROR', () => {
        expect(codeOf(() => pipe.transform('not-a-uuid'))).toBe('VALIDATION_ERROR');
        expect(codeOf(() => pipe.transform([KEY, KEY]))).toBe('VALIDATION_ERROR');
    });
});
