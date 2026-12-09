import type { Purchase } from '../api/types';
import { guidanceFor } from '../purchases/purchase-guidance';
import { Notice, type NoticeTone } from './Notice';

/** An expired reservation is something to act on, not a failure: it reads as a warning. */
function toneFor(purchase: Purchase, guidanceTone: 'success' | 'info' | 'error'): NoticeTone {
    return purchase.status === 'EXPIRED' && guidanceTone === 'error' ? 'warning' : guidanceTone;
}

interface GuidanceNoticeProps {
    purchase: Purchase;
    banner?: boolean;
    role?: 'alert' | 'status';
}

/** What to tell the buyer about a purchase, in the tone its status calls for. */
export function GuidanceNotice({ purchase, banner = false, role }: GuidanceNoticeProps) {
    const guidance = guidanceFor(purchase.status, purchase.folio);
    return (
        <Notice tone={toneFor(purchase, guidance.tone)} banner={banner} role={role}>
            <p>{guidance.message}</p>
        </Notice>
    );
}
