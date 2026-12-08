import { describe, expect, it } from 'vitest';
import { resolveSeedOptions } from './development.seed.js';

describe('resolveSeedOptions', () => {
    it('returns the POS API key from the validated configuration', () => {
        expect(resolveSeedOptions({ SEED_POS_API_KEY: 'dev-pos-key-0123456789' })).toEqual({
            posApiKey: 'dev-pos-key-0123456789',
        });
    });

    it('fails with a clear message when SEED_POS_API_KEY is missing', () => {
        expect(() => resolveSeedOptions({ SEED_POS_API_KEY: undefined })).toThrow(
            'SEED_POS_API_KEY is required to run the seed',
        );
    });
});
