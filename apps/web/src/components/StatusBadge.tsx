import type { PurchaseStatus } from '../api/types';
import { statusLabel } from '../purchases/purchase-guidance';
import { Badge, type BadgeTone } from './Badge';

const STATUS_TONES: Record<PurchaseStatus, BadgeTone> = {
    PENDING_PAYMENT: 'info',
    CONFIRMED: 'success',
    PAYMENT_FAILED: 'danger',
    EXPIRED: 'warning',
};

export function StatusBadge({ status }: { status: PurchaseStatus }) {
    return <Badge tone={STATUS_TONES[status]}>{statusLabel(status)}</Badge>;
}
