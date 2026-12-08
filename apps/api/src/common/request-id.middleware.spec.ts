import { describe, expect, it } from 'vitest';
import { resolveRequestId } from './request-id.middleware.js';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

describe('resolveRequestId', () => {
    it('honors a safe incoming id', () => {
        expect(resolveRequestId('abc-123_DEF.9')).toBe('abc-123_DEF.9');
        expect(resolveRequestId('a'.repeat(64))).toBe('a'.repeat(64));
    });

    it.each([
        ['missing', undefined],
        ['empty', ''],
        ['too long', 'a'.repeat(65)],
        ['unsafe characters', 'abc def'],
        ['header injection', 'abc\r\nSet-Cookie: x'],
        ['repeated header', ['a', 'b']],
    ])('generates a UUID when the incoming id is %s', (_label, header) => {
        expect(resolveRequestId(header)).toMatch(UUID_PATTERN);
    });
});
