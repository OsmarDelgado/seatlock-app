import { describe, expect, it } from 'vitest';
import type { PurchaseStatus } from '../api/types';
import { expiredReservationMessage, guidanceFor, statusLabel } from './purchase-guidance';

describe('statusLabel', () => {
    it('gives every status a text label', () => {
        expect(statusLabel('PENDING_PAYMENT')).toBe('Confirming payment');
        expect(statusLabel('CONFIRMED')).toBe('Confirmed');
        expect(statusLabel('PAYMENT_FAILED')).toBe('Payment failed');
        expect(statusLabel('EXPIRED')).toBe('Expired');
    });
});

describe('guidanceFor', () => {
    it('explains a pending purchase and offers to check again', () => {
        const guidance = guidanceFor('PENDING_PAYMENT', 'SLK-A');
        expect(guidance.tone).toBe('info');
        expect(guidance.message).toContain('We are still confirming your payment');
        expect(guidance.canCheckAgain).toBe(true);
    });

    it('reports a confirmed purchase as success', () => {
        expect(guidanceFor('CONFIRMED', 'SLK-A')).toMatchObject({ tone: 'success', canCheckAgain: false });
    });

    it('says the payment was not completed and the seats were released', () => {
        const guidance = guidanceFor('PAYMENT_FAILED', 'SLK-A');
        expect(guidance.tone).toBe('error');
        expect(guidance.message).toMatch(/payment was not completed/i);
        expect(guidance.message).toMatch(/seats were released/i);
    });

    it('carries the refund guidance with the folio for an expired purchase', () => {
        const statuses: PurchaseStatus[] = ['EXPIRED'];
        for (const status of statuses) {
            expect(guidanceFor(status, 'SLK-A').message).toBe(expiredReservationMessage('SLK-A'));
        }
        expect(expiredReservationMessage('SLK-A')).toBe(
            'Your reservation expired before the payment was confirmed. If you were charged, keep your folio (SLK-A) and contact support to get a refund.',
        );
    });
});
