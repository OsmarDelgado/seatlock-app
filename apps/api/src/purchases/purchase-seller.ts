import { SalesChannel } from './entities/purchase.entity.js';
import { POS_IDEMPOTENCY_SCOPE_PREFIX, POS_PURCHASES_PATH, WEB_IDEMPOTENCY_SCOPE } from './purchases.constants.js';

/**
 * Who sells a purchase. The server decides it (the web controller says WEB, the POS controller says POS with the
 * authenticated cashier); nothing in a request body can influence it.
 */
export type PurchaseSeller = WebSeller | PosSeller;

export interface WebSeller {
    channel: typeof SalesChannel.Web;
}

export interface PosSeller {
    channel: typeof SalesChannel.Pos;
    cashier: { id: string };
}

/** `web` or `pos:<cashierId>`: idempotency keys never collide across channels or cashiers. */
export function idempotencyScopeOf(seller: PurchaseSeller): string {
    switch (seller.channel) {
        case SalesChannel.Web:
            return WEB_IDEMPOTENCY_SCOPE;
        case SalesChannel.Pos:
            return `${POS_IDEMPOTENCY_SCOPE_PREFIX}${seller.cashier.id}`;
    }
}

export function cashierIdOf(seller: PurchaseSeller): string | null {
    return seller.channel === SalesChannel.Pos ? seller.cashier.id : null;
}

/** The `Location` of a created purchase. Only the POS has a resource addressable by folio (the web one needs the email). */
export function locationOf(seller: PurchaseSeller, folio: string): string | undefined {
    return seller.channel === SalesChannel.Pos ? `${POS_PURCHASES_PATH}/${folio}` : undefined;
}
