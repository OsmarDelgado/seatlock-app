import { maskBuyerEmail, maskBuyerName } from './buyer-masking.js';
import { PurchaseStatus, SalesChannel } from './entities/purchase.entity.js';
import type { IssuedTicket, PurchaseLine, PurchaseRecord } from './purchases.repository.js';

/** The purchase as the API returns it (CLAUDE.md section 5). `tickets` exists only once CONFIRMED. */
export interface PurchaseRepresentation {
    folio: string;
    status: PurchaseStatus;
    channel: string;
    /** Only on point-of-sale purchases: who sold them. */
    cashier?: { id: string; name: string };
    trip: { id: string; origin: string; destination: string; departureAt: string };
    items: PurchaseLine[];
    tickets?: IssuedTicket[];
    totalCents: number;
    currency: string;
    buyer: { name: string | null; email: string | null } | null;
    createdAt: string;
    confirmedAt: string | null;
    expiresAt: string;
}

/**
 * The web channel never shows the buyer in clear text: only the masked form leaves the service. A point-of-sale
 * purchase is read by the cashier who sold it, so its buyer (when there is one) is shown as stored and the
 * cashier is named.
 */
export function toPurchaseRepresentation(record: PurchaseRecord): PurchaseRepresentation {
    const hasBuyer = record.buyerName !== null || record.buyerEmail !== null;
    const representation: PurchaseRepresentation = {
        folio: record.folio,
        status: record.status,
        channel: record.channel,
        ...(record.cashier === null ? {} : { cashier: record.cashier }),
        trip: {
            id: record.trip.id,
            origin: record.trip.origin,
            destination: record.trip.destination,
            departureAt: record.trip.departureAt.toISOString(),
        },
        items: record.items,
        totalCents: record.totalCents,
        currency: record.currency,
        buyer: hasBuyer ? presentBuyer(record) : null,
        createdAt: record.createdAt.toISOString(),
        confirmedAt: record.confirmedAt?.toISOString() ?? null,
        expiresAt: record.expiresAt.toISOString(),
    };
    if (record.status === PurchaseStatus.Confirmed) {
        representation.tickets = record.tickets;
    }
    return representation;
}

function presentBuyer(record: PurchaseRecord): { name: string | null; email: string | null } {
    if (record.channel === SalesChannel.Pos) {
        return { name: record.buyerName, email: record.buyerEmail };
    }
    return { name: maskBuyerName(record.buyerName), email: maskBuyerEmail(record.buyerEmail) };
}
