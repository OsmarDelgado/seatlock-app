import { describe, expect, it } from 'vitest';
import { toPurchaseRepresentation } from './purchase-representation.js';
import { toHttpResponse } from './purchase-outcome.js';
import type { PurchaseRecord } from './purchases.repository.js';

function record(overrides: Partial<PurchaseRecord> = {}): PurchaseRecord {
    return {
        id: 'id-1',
        folio: 'SLK-AAAA-BBBB-CCCC',
        status: 'CONFIRMED',
        channel: 'WEB',
        trip: { id: 't1', origin: 'Puebla', destination: 'Oaxaca', departureAt: new Date('2031-03-10T15:00:00Z') },
        buyerName: 'Osmar Medina',
        buyerEmail: 'osmar@gmail.com',
        totalCents: 90000,
        currency: 'MXN',
        requestHash: 'h'.repeat(64),
        paymentResult: 'SUCCEEDED',
        createdAt: new Date('2031-03-01T10:00:00Z'),
        confirmedAt: new Date('2031-03-01T10:00:02Z'),
        expiresAt: new Date('2031-03-01T10:10:00Z'),
        items: [{ tierCode: 'GENERAL', tierName: 'General', quantity: 2, unitPriceCents: 45000, subtotalCents: 90000 }],
        tickets: [
            { code: 'AAAAAAAAAAAAAAAA', tierCode: 'GENERAL' },
            { code: 'BBBBBBBBBBBBBBBB', tierCode: 'GENERAL' },
        ],
        ...overrides,
    };
}

describe('toPurchaseRepresentation', () => {
    it('masks the buyer and never exposes the stored clear text', () => {
        const representation = toPurchaseRepresentation(record());

        expect(representation.buyer).toEqual({ name: 'Os*** M.', email: 'o***@gmail.com' });
        expect(JSON.stringify(representation)).not.toContain('osmar@gmail.com');
        expect(JSON.stringify(representation)).not.toContain('Medina');
    });

    it('includes the tickets only when the purchase is confirmed', () => {
        expect(toPurchaseRepresentation(record()).tickets).toHaveLength(2);
        const pending = toPurchaseRepresentation(record({ status: 'PENDING_PAYMENT', confirmedAt: null, tickets: [] }));
        expect(pending).not.toHaveProperty('tickets');
        expect(pending.confirmedAt).toBeNull();
    });

    it('serializes dates as ISO strings and keeps an anonymous buyer as null', () => {
        const representation = toPurchaseRepresentation(record({ buyerName: null, buyerEmail: null }));

        expect(representation.buyer).toBeNull();
        expect(representation.trip.departureAt).toBe('2031-03-10T15:00:00.000Z');
        expect(representation.expiresAt).toBe('2031-03-01T10:10:00.000Z');
    });
});

describe('toHttpResponse', () => {
    const purchase = toPurchaseRepresentation(record());

    it('answers with the outcome status and a JSON body', async () => {
        const response = toHttpResponse({ status: 202, replayed: false, purchase });

        expect(response.status).toBe(202);
        expect(response.headers.get('content-type')).toBe('application/json; charset=utf-8');
        expect(response.headers.has('idempotent-replayed')).toBe(false);
        expect(((await response.json()) as { folio: string }).folio).toBe('SLK-AAAA-BBBB-CCCC');
    });

    it('marks a replay with Idempotent-Replayed', () => {
        const response = toHttpResponse({ status: 201, replayed: true, purchase });

        expect(response.headers.get('idempotent-replayed')).toBe('true');
    });
});
