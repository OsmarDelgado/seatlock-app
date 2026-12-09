import { describe, expect, it } from 'vitest';
import { errorMessages } from '../checkout/cart';
import { toCreatePosPurchaseBody, validatePosSale } from './pos-sale';

const ONE_TICKET = { GENERAL: 1 };

describe('validatePosSale', () => {
    it('accepts an anonymous sale: no name and no email', () => {
        expect(validatePosSale({ quantities: ONE_TICKET, name: '', email: '' })).toEqual({});
    });

    it('accepts a sale with both a name and a valid email', () => {
        expect(validatePosSale({ quantities: ONE_TICKET, name: 'Ana', email: 'ana@example.com' })).toEqual({});
    });

    it('treats blank spaces as empty', () => {
        expect(validatePosSale({ quantities: ONE_TICKET, name: '   ', email: ' ' })).toEqual({});
    });

    it('asks for the email when only the name is given', () => {
        const errors = validatePosSale({ quantities: ONE_TICKET, name: 'Ana', email: '' });
        expect(errors.name).toBeUndefined();
        expect(errors.email).toMatch(/email/i);
    });

    it('asks for the name when only the email is given', () => {
        const errors = validatePosSale({ quantities: ONE_TICKET, name: '', email: 'ana@example.com' });
        expect(errors.email).toBeUndefined();
        expect(errors.name).toMatch(/name/i);
    });

    it('rejects an email that is not valid once a buyer is started', () => {
        const errors = validatePosSale({ quantities: ONE_TICKET, name: 'Ana', email: 'not-an-email' });
        expect(errors.email).toMatch(/valid email/i);
    });

    it('rejects names and emails that are too long', () => {
        const errors = validatePosSale({
            quantities: ONE_TICKET,
            name: 'n'.repeat(121),
            email: `${'e'.repeat(250)}@example.com`,
        });
        expect(errors.name).toMatch(/120/);
        expect(errors.email).toMatch(/254/);
    });

    it('requires at least one ticket, and lists it first', () => {
        const errors = validatePosSale({ quantities: {}, name: 'Ana', email: '' });
        expect(errors.tickets).toBe('Choose at least one ticket.');
        expect(errorMessages(errors)[0]).toBe('Choose at least one ticket.');
    });
});

describe('toCreatePosPurchaseBody', () => {
    const draft = {
        tripId: 'trip-1',
        quantities: { PREFERRED: 1, GENERAL: 2, EMPTY: 0 },
        name: '  Ana Perez ',
        email: ' ana@example.com ',
        paymentToken: 'tok_success',
    };

    it('keeps tiers with tickets, sorted by code, and a trimmed buyer', () => {
        expect(toCreatePosPurchaseBody(draft)).toEqual({
            tripId: 'trip-1',
            items: [
                { tierCode: 'GENERAL', quantity: 2 },
                { tierCode: 'PREFERRED', quantity: 1 },
            ],
            buyer: { name: 'Ana Perez', email: 'ana@example.com' },
            payment: { token: 'tok_success' },
        });
    });

    it('leaves the buyer out of an anonymous sale', () => {
        const body = toCreatePosPurchaseBody({ ...draft, name: ' ', email: '' });
        expect('buyer' in body).toBe(false);
    });
});
