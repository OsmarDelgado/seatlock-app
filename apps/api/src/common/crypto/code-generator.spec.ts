import { describe, expect, it } from 'vitest';
import { CodeGenerator, CROCKFORD_BASE32_ALPHABET, randomCrockfordString } from './code-generator.js';

const FOLIO_PATTERN = /^SLK-[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}$/;
const TICKET_CODE_PATTERN = /^[0-9A-HJKMNP-TV-Z]{16}$/;
const SAMPLE_SIZE = 1_000;

describe('CROCKFORD_BASE32_ALPHABET', () => {
    it('has 32 distinct symbols and excludes I, L, O and U', () => {
        expect(CROCKFORD_BASE32_ALPHABET).toHaveLength(32);
        expect(new Set(CROCKFORD_BASE32_ALPHABET).size).toBe(32);
        expect(CROCKFORD_BASE32_ALPHABET).not.toMatch(/[ILOU]/);
    });
});

describe('randomCrockfordString', () => {
    it('returns the requested length using only the alphabet', () => {
        const value = randomCrockfordString(64);

        expect(value).toHaveLength(64);
        for (const symbol of value) {
            expect(CROCKFORD_BASE32_ALPHABET).toContain(symbol);
        }
    });

    it('eventually uses every symbol of the alphabet', () => {
        const seen = new Set(randomCrockfordString(4_000));

        expect(seen.size).toBe(32);
    });
});

describe('CodeGenerator', () => {
    const generator = new CodeGenerator();

    it('generates folios as SLK- plus three groups of four Crockford symbols', () => {
        expect(generator.generateFolio()).toMatch(FOLIO_PATTERN);
    });

    it('generates ticket codes of sixteen Crockford symbols', () => {
        expect(generator.generateTicketCode()).toMatch(TICKET_CODE_PATTERN);
    });

    it('does not repeat folios or ticket codes across a large sample', () => {
        const folios = new Set(Array.from({ length: SAMPLE_SIZE }, () => generator.generateFolio()));
        const ticketCodes = new Set(Array.from({ length: SAMPLE_SIZE }, () => generator.generateTicketCode()));

        expect(folios.size).toBe(SAMPLE_SIZE);
        expect(ticketCodes.size).toBe(SAMPLE_SIZE);
    });
});
