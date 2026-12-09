import { createHash, timingSafeEqual } from 'node:crypto';

/** The SHA-256 hex digest stored in `cashiers.api_key_hash`. The single place that hashes a POS key. */
export function hashPosKey(key: string): string {
    return createHash('sha256').update(key).digest('hex');
}

/**
 * Equality of two key digests with `timingSafeEqual`, as defence in depth. The cashier is found by an SQL lookup
 * on the digest, which is not constant-time; it leaks no usable timing oracle because the digest of a
 * high-entropy key cannot be steered by an attacker. Both digests are compared as raw bytes of equal length; a
 * length mismatch (never a valid digest pair) is simply false.
 */
export function isSameKeyHash(presentedHash: string, storedHash: string): boolean {
    const presented = Buffer.from(presentedHash, 'hex');
    const stored = Buffer.from(storedHash, 'hex');
    if (presented.length === 0 || presented.length !== stored.length) {
        return false;
    }
    return timingSafeEqual(presented, stored);
}
