import type { PurchaseStatus } from '../api/types';

export type GuidanceTone = 'success' | 'info' | 'error';

export interface PurchaseGuidance {
    tone: GuidanceTone;
    message: string;
    /** True when the status may still change, so asking again makes sense. */
    canCheckAgain: boolean;
}

const STATUS_LABELS: Record<PurchaseStatus, string> = {
    PENDING_PAYMENT: 'Confirming payment',
    CONFIRMED: 'Confirmed',
    PAYMENT_FAILED: 'Payment failed',
    EXPIRED: 'Expired',
};

export function statusLabel(status: PurchaseStatus): string {
    return STATUS_LABELS[status];
}

export function expiredReservationMessage(folio: string): string {
    return `Your reservation expired before the payment was confirmed. If you were charged, keep your folio (${folio}) and contact support to get a refund.`;
}

/** What to tell the buyer about a purchase in the given status. */
export function guidanceFor(status: PurchaseStatus, folio: string): PurchaseGuidance {
    switch (status) {
        case 'PENDING_PAYMENT':
            return {
                tone: 'info',
                message:
                    'We are still confirming your payment. Your seats are held for a short time; check again in a moment.',
                canCheckAgain: true,
            };
        case 'CONFIRMED':
            return { tone: 'success', message: 'Your seats are booked. Your tickets are below.', canCheckAgain: false };
        case 'PAYMENT_FAILED':
            return {
                tone: 'error',
                message: 'The payment was not completed, so you were not charged and the seats were released.',
                canCheckAgain: false,
            };
        case 'EXPIRED':
            return { tone: 'error', message: expiredReservationMessage(folio), canCheckAgain: false };
    }
}
