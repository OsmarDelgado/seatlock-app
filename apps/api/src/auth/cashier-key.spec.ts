import { createHash, timingSafeEqual } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { hashPosKey, isSameKeyHash } from './cashier-key.js';

vi.mock('node:crypto', async (importOriginal) => {
    const actual = await importOriginal<typeof import('node:crypto')>();
    return { ...actual, timingSafeEqual: vi.fn(actual.timingSafeEqual) };
});

describe('hashPosKey', () => {
    it('is the lowercase SHA-256 hex digest of the key', () => {
        const hash = hashPosKey('dev-pos-key');
        expect(hash).toBe(createHash('sha256').update('dev-pos-key').digest('hex'));
        expect(hash).toMatch(/^[0-9a-f]{64}$/);
    });

    it('is stable and distinguishes case and whitespace', () => {
        expect(hashPosKey('abc')).toBe(hashPosKey('abc'));
        expect(hashPosKey('abc')).not.toBe(hashPosKey('ABC'));
        expect(hashPosKey('abc')).not.toBe(hashPosKey(' abc'));
    });
});

describe('isSameKeyHash', () => {
    beforeEach(() => {
        vi.mocked(timingSafeEqual).mockClear();
    });

    it('is true for equal digests, using timingSafeEqual', () => {
        const hash = hashPosKey('abc');
        expect(isSameKeyHash(hash, hash)).toBe(true);
        expect(timingSafeEqual).toHaveBeenCalledTimes(1);
    });

    it('is false for different digests, still using timingSafeEqual', () => {
        expect(isSameKeyHash(hashPosKey('abc'), hashPosKey('abd'))).toBe(false);
        expect(timingSafeEqual).toHaveBeenCalledTimes(1);
    });

    it('is false, without throwing, when the lengths differ', () => {
        expect(isSameKeyHash(hashPosKey('abc'), 'abcd')).toBe(false);
        expect(isSameKeyHash('', '')).toBe(false);
    });
});
