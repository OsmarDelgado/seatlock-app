import { describe, expect, it } from 'vitest';
import { readText } from './form-data';

describe('readText', () => {
    it('returns the trimmed text of a field', () => {
        const data = new FormData();
        data.set('name', '  Ana  ');
        expect(readText(data, 'name')).toBe('Ana');
    });

    it('returns an empty string for a missing field or a file', () => {
        const data = new FormData();
        data.set('file', new Blob(['x']), 'x.txt');
        expect(readText(data, 'missing')).toBe('');
        expect(readText(data, 'file')).toBe('');
    });
});
