import { describe, expect, it } from 'vitest';
import { formatTicketCode } from './ticket-code';

describe('formatTicketCode', () => {
    it('groups a 16-character code in blocks of four', () => {
        expect(formatTicketCode('9A4F7B2C8E1D4K9M')).toBe('9A4F-7B2C-8E1D-4K9M');
    });

    it('leaves a code of any other length untouched', () => {
        expect(formatTicketCode('SHORT')).toBe('SHORT');
        expect(formatTicketCode('9A4F7B2C8E1D4K9MX')).toBe('9A4F7B2C8E1D4K9MX');
    });
});
