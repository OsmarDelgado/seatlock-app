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
        cashier: null,
        trip: { id: 't1', origin: 'Puebla', destination: 'Oaxaca', departureAt: new Date('2031-03-10T15:00:00Z') },
        buyerName: 'Maria Lopez',
        buyerEmail: 'maria@example.com',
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

        expect(representation.buyer).toEqual({ name: 'Ma*** L.', email: 'm***@example.com' });
        expect(JSON.stringify(representation)).not.toContain('maria@example.com');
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

describe('toPurchaseRepresentation for the point of sale', () => {
    const pos = { channel: 'POS', cashier: { id: 'c-1', name: 'Ana' } } as const;

    it('returns the buyer unmasked and names the cashier', () => {
        const representation = toPurchaseRepresentation(record(pos));

        expect(representation.channel).toBe('POS');
        expect(representation.cashier).toEqual({ id: 'c-1', name: 'Ana' });
        expect(representation.buyer).toEqual({ name: 'Maria Lopez', email: 'maria@example.com' });
    });

    it('keeps an anonymous sale as a null buyer', () => {
        const representation = toPurchaseRepresentation(record({ ...pos, buyerName: null, buyerEmail: null }));

        expect(representation.buyer).toBeNull();
    });

    it('never adds a cashier member to a web purchase', () => {
        expect(toPurchaseRepresentation(record())).not.toHaveProperty('cashier');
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

    it('sets Location only when the outcome carries one', () => {
        const located = toHttpResponse({ status: 201, replayed: false, purchase, location: '/api/pos/purchases/X' });

        expect(located.headers.get('location')).toBe('/api/pos/purchases/X');
        expect(toHttpResponse({ status: 201, replayed: false, purchase }).headers.has('location')).toBe(false);
    });

    it('marks a replay with Idempotent-Replayed', () => {
        const response = toHttpResponse({ status: 201, replayed: true, purchase });

        expect(response.headers.get('idempotent-replayed')).toBe('true');
    });
});
