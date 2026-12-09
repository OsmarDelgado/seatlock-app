import { randomInt } from 'node:crypto';
import { Injectable } from '@nestjs/common';

/** Crockford Base32: digits and uppercase letters without I, L, O and U, so codes are easy to read aloud. */
export const CROCKFORD_BASE32_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

const FOLIO_PREFIX = 'SLK';
const FOLIO_GROUP_COUNT = 3;
const FOLIO_GROUP_LENGTH = 4;
const TICKET_CODE_LENGTH = 16;

/** Random Crockford Base32 string from a CSPRNG (`crypto.randomInt`), never sequential. */
export function randomCrockfordString(length: number): string {
    let value = '';
    for (let index = 0; index < length; index += 1) {
        value += CROCKFORD_BASE32_ALPHABET[randomInt(CROCKFORD_BASE32_ALPHABET.length)];
    }
    return value;
}

/**
 * Generates purchase folios and ticket codes. It is an injectable provider so tests can replace it
 * (for example, to force a repeated folio and exercise the savepoint retry).
 */
@Injectable()
export class CodeGenerator {
    /** `SLK-` plus 12 Crockford symbols in three groups, e.g. `SLK-7K3M-Q9XD-2HPA`. */
    generateFolio(): string {
        const groups = Array.from({ length: FOLIO_GROUP_COUNT }, () => randomCrockfordString(FOLIO_GROUP_LENGTH));
        return [FOLIO_PREFIX, ...groups].join('-');
    }

    /** 16 Crockford symbols. */
    generateTicketCode(): string {
        return randomCrockfordString(TICKET_CODE_LENGTH);
    }
}
