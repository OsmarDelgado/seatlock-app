import { Injectable } from '@nestjs/common';
import { DataSource, type EntityManager, QueryFailedError } from 'typeorm';
import { DatabaseConstraint, PostgresErrorCode } from '../common/database-constraints.js';
import { updateReturning } from './update-returning.js';
import { type PaymentResult, type PurchaseStatus, SalesChannel } from './entities/purchase.entity.js';

const INSERT_SAVEPOINT = 'purchase_insert';

export interface NewPendingPurchase {
    folio: string;
    tripId: string;
    channel: SalesChannel;
    cashierId: string | null;
    buyerName: string | null;
    buyerEmail: string | null;
    /** Placeholder until the tiers are reserved; replaced by the tier currency with the total. */
    currency: string;
    idempotencyScope: string;
    idempotencyKey: string;
    requestHash: string;
    ttlSeconds: number;
}

export type PendingInsertResult =
    { kind: 'inserted'; id: string; expiresAt: Date } | { kind: 'idempotency_conflict' } | { kind: 'folio_collision' };

export interface PurchaseItemToSettle {
    id: string;
    tierId: string;
    tierCode: string;
    quantity: number;
}

export interface PurchaseLine {
    tierCode: string;
    tierName: string;
    quantity: number;
    unitPriceCents: number;
    subtotalCents: number;
}

export interface IssuedTicket {
    code: string;
    tierCode: string;
}

/** A purchase as stored, with everything the representation needs. */
export interface PurchaseRecord {
    id: string;
    folio: string;
    status: PurchaseStatus;
    channel: SalesChannel;
    /** Who sold it; null for the web channel. Never carries the key digest. */
    cashier: { id: string; name: string } | null;
    trip: { id: string; origin: string; destination: string; departureAt: Date };
    buyerName: string | null;
    buyerEmail: string | null;
    totalCents: number;
    currency: string;
    requestHash: string;
    paymentResult: PaymentResult | null;
    createdAt: Date;
    confirmedAt: Date | null;
    expiresAt: Date;
    items: PurchaseLine[];
    tickets: IssuedTicket[];
}

interface PendingInsertRow {
    id: string;
    expires_at: Date;
}

interface IdRow {
    id: string;
}

export interface StalePurchase {
    id: string;
    folio: string;
}

export interface TierQuantity {
    tierId: string;
    quantity: number;
}

/** A purchase whose charge succeeded but whose confirmation is still to be completed. */
export interface ChargedPurchase {
    id: string;
    folio: string;
    channel: SalesChannel;
    cashierId: string | null;
    reference: string | null;
}

interface ChargedPurchaseRow {
    id: string;
    folio: string;
    channel: SalesChannel;
    cashier_id: string | null;
    payment_reference: string | null;
}

interface StalePurchaseRow {
    id: string;
    folio: string;
}

interface TierQuantityRow {
    tier_id: string;
    quantity: number;
}

interface PurchaseRow {
    id: string;
    folio: string;
    status: PurchaseStatus;
    channel: SalesChannel;
    cashier_id: string | null;
    cashier_name: string | null;
    trip_id: string;
    trip_origin: string;
    trip_destination: string;
    trip_departure_at: Date;
    buyer_name: string | null;
    buyer_email: string | null;
    total_cents: number;
    currency: string;
    request_hash: string;
    payment_result: PaymentResult | null;
    created_at: Date;
    confirmed_at: Date | null;
    expires_at: Date;
}

interface PurchaseLineRow {
    tier_code: string;
    tier_name: string;
    quantity: number;
    unit_price_cents: number;
    subtotal_cents: number;
}

interface TicketRow {
    code: string;
    tier_code: string;
}

interface ItemToSettleRow {
    id: string;
    tier_id: string;
    tier_code: string;
    quantity: number;
}

const SELECT_PURCHASE = `
    SELECT p.id, p.folio, p.status, p.channel, p.cashier_id, c.name AS cashier_name, p.trip_id,
           t.origin AS trip_origin, t.destination AS trip_destination, t.departure_at AS trip_departure_at, p.buyer_name, p.buyer_email, p.total_cents, p.currency,
           p.request_hash, p.payment_result, p.created_at, p.confirmed_at, p.expires_at
    FROM purchases p
    JOIN trips t ON t.id = p.trip_id
    LEFT JOIN cashiers c ON c.id = p.cashier_id
`;

/** The ways to look a purchase up; the fragments are constants, the values are bound parameters. */
const WHERE_ID = `WHERE p.id = $1`;
const WHERE_IDEMPOTENCY = `WHERE p.idempotency_scope = $1 AND p.idempotency_key = $2`;
const WHERE_POS_FOLIO_AND_CASHIER = `WHERE p.folio = $1 AND p.channel = '${SalesChannel.Pos}' AND p.cashier_id = $2`;
const WHERE_WEB_FOLIO_AND_EMAIL = `WHERE p.folio = $1 AND p.buyer_email = $2 AND p.channel = '${SalesChannel.Web}'`;

function isFolioCollision(error: unknown): boolean {
    if (!(error instanceof QueryFailedError)) {
        return false;
    }
    const { code, constraint } = error.driverError as { code?: string; constraint?: string };
    return code === PostgresErrorCode.UniqueViolation && constraint === DatabaseConstraint.PurchasesFolio;
}

@Injectable()
export class PurchasesRepository {
    constructor(private readonly dataSource: DataSource) {}

    /**
     * Inserts the PENDING_PAYMENT purchase inside a savepoint. `ON CONFLICT` covers only the idempotency
     * constraint; a folio collision raises 23505, which would abort the whole transaction, so it is rolled
     * back to the savepoint and reported for the caller to retry with a new folio.
     */
    async insertPending(manager: EntityManager, purchase: NewPendingPurchase): Promise<PendingInsertResult> {
        await manager.query(`SAVEPOINT ${INSERT_SAVEPOINT}`);
        try {
            const rows: PendingInsertRow[] = await manager.query(
                `
                INSERT INTO purchases (folio, trip_id, channel, cashier_id, buyer_name, buyer_email, status,
                                       total_cents, currency, idempotency_scope, idempotency_key, request_hash,
                                       expires_at)
                VALUES ($1, $2, $3, $4, $5, $6, 'PENDING_PAYMENT', 0, $7, $8, $9, $10,
                        now() + make_interval(secs => $11::double precision))
                ON CONFLICT (idempotency_scope, idempotency_key) DO NOTHING
                RETURNING id, expires_at
                `,
                [
                    purchase.folio,
                    purchase.tripId,
                    purchase.channel,
                    purchase.cashierId,
                    purchase.buyerName,
                    purchase.buyerEmail,
                    purchase.currency,
                    purchase.idempotencyScope,
                    purchase.idempotencyKey,
                    purchase.requestHash,
                    purchase.ttlSeconds,
                ],
            );
            await manager.query(`RELEASE SAVEPOINT ${INSERT_SAVEPOINT}`);
            if (rows.length === 0) {
                return { kind: 'idempotency_conflict' };
            }
            return { kind: 'inserted', id: rows[0].id, expiresAt: rows[0].expires_at };
        } catch (error) {
            if (!isFolioCollision(error)) {
                throw error;
            }
            await manager.query(`ROLLBACK TO SAVEPOINT ${INSERT_SAVEPOINT}`);
            return { kind: 'folio_collision' };
        }
    }

    async insertItem(
        manager: EntityManager,
        item: { purchaseId: string; tierId: string; quantity: number; unitPriceCents: number; subtotalCents: number },
    ): Promise<void> {
        await manager.query(
            `
            INSERT INTO purchase_items (purchase_id, tier_id, quantity, unit_price_cents, subtotal_cents)
            VALUES ($1, $2, $3, $4, $5)
            `,
            [item.purchaseId, item.tierId, item.quantity, item.unitPriceCents, item.subtotalCents],
        );
    }

    async setTotal(manager: EntityManager, purchaseId: string, totalCents: number, currency: string): Promise<void> {
        await manager.query(`UPDATE purchases SET total_cents = $2, currency = $3, updated_at = now() WHERE id = $1`, [
            purchaseId,
            totalCents,
            currency,
        ]);
    }

    /** The items of a purchase ordered by tier id, the global lock order (prevents deadlocks). */
    async findItemsToSettle(manager: EntityManager, purchaseId: string): Promise<PurchaseItemToSettle[]> {
        const rows: ItemToSettleRow[] = await manager.query(
            `
            SELECT pi.id, pi.tier_id, tt.code AS tier_code, pi.quantity
            FROM purchase_items pi
            JOIN ticket_tiers tt ON tt.id = pi.tier_id
            WHERE pi.purchase_id = $1
            ORDER BY pi.tier_id
            `,
            [purchaseId],
        );
        return rows.map((row) => ({
            id: row.id,
            tierId: row.tier_id,
            tierCode: row.tier_code,
            quantity: row.quantity,
        }));
    }

    /** Guarded by the status: false means the purchase is no longer PENDING_PAYMENT (it expired). */
    async markConfirmed(manager: EntityManager, purchaseId: string, reference: string | null): Promise<boolean> {
        const rows = await updateReturning<IdRow>(
            manager,
            `
            UPDATE purchases
            SET status = 'CONFIRMED', confirmed_at = now(), payment_result = 'SUCCEEDED', payment_reference = $2,
                updated_at = now()
            WHERE id = $1 AND status = 'PENDING_PAYMENT'
            RETURNING id
            `,
            [purchaseId, reference],
        );
        return rows.length === 1;
    }

    /**
     * Records that the gateway took the money while the purchase stays PENDING_PAYMENT, so it is neither replayed
     * as "still charging" nor expired. Guarded by the status: false means it is no longer pending.
     */
    async recordSucceededCharge(
        manager: EntityManager,
        purchaseId: string,
        reference: string | null,
    ): Promise<boolean> {
        const rows = await updateReturning<IdRow>(
            manager,
            `
            UPDATE purchases
            SET payment_result = 'SUCCEEDED', payment_reference = $2, updated_at = now()
            WHERE id = $1 AND status = 'PENDING_PAYMENT'
            RETURNING id
            `,
            [purchaseId, reference],
        );
        return rows.length === 1;
    }

    /** The charge succeeded after the reservation expired: keep the evidence so the money can be refunded. */
    async markRefundRequired(manager: EntityManager, purchaseId: string, reference: string | null): Promise<void> {
        await manager.query(
            `
            UPDATE purchases
            SET refund_required = true, payment_result = 'SUCCEEDED', payment_reference = $2, updated_at = now()
            WHERE id = $1
            `,
            [purchaseId, reference],
        );
    }

    async markPaymentFailed(manager: EntityManager, purchaseId: string): Promise<boolean> {
        const rows = await updateReturning<IdRow>(
            manager,
            `
            UPDATE purchases
            SET status = 'PAYMENT_FAILED', payment_result = 'DECLINED', updated_at = now()
            WHERE id = $1 AND status = 'PENDING_PAYMENT'
            RETURNING id
            `,
            [purchaseId],
        );
        return rows.length === 1;
    }

    /** Only records the unknown outcome; the reservation stays until `expires_at`. */
    async markPaymentUnknown(manager: EntityManager, purchaseId: string): Promise<boolean> {
        const rows = await updateReturning<IdRow>(
            manager,
            `
            UPDATE purchases
            SET payment_result = 'UNKNOWN', updated_at = now()
            WHERE id = $1 AND status = 'PENDING_PAYMENT'
            RETURNING id
            `,
            [purchaseId],
        );
        return rows.length === 1;
    }

    /**
     * Stores one ticket. A code that already exists is skipped by `ON CONFLICT` (no aborted transaction)
     * and reported as false so the caller draws another code.
     */
    async insertTicket(manager: EntityManager, purchaseItemId: string, code: string): Promise<boolean> {
        const rows: IdRow[] = await manager.query(
            `
            INSERT INTO tickets (purchase_item_id, code) VALUES ($1, $2)
            ON CONFLICT (code) DO NOTHING
            RETURNING id
            `,
            [purchaseItemId, code],
        );
        return rows.length === 1;
    }

    /**
     * Locks the oldest PENDING_PAYMENT purchases whose reservation ended before `now`. A purchase whose charge
     * succeeded is never listed: the customer paid, so it is finalized, not expired. `SKIP LOCKED` leaves the
     * rows another expiry run (or a settling request) holds to whoever holds them.
     */
    async lockStalePending(manager: EntityManager, now: Date, limit: number): Promise<StalePurchase[]> {
        const rows: StalePurchaseRow[] = await manager.query(
            `
            SELECT id, folio
            FROM purchases
            WHERE status = 'PENDING_PAYMENT' AND expires_at < $1 AND payment_result IS DISTINCT FROM 'SUCCEEDED'
            ORDER BY expires_at
            LIMIT $2
            FOR UPDATE SKIP LOCKED
            `,
            [now, limit],
        );
        return rows.map((row) => ({ id: row.id, folio: row.folio }));
    }

    /** The oldest purchases charged but not yet confirmed. A plain read: each one is locked on its own later. */
    async findChargedPending(manager: EntityManager, limit: number): Promise<ChargedPurchase[]> {
        const rows: ChargedPurchaseRow[] = await manager.query(
            `
            SELECT id, folio, channel, cashier_id, payment_reference
            FROM purchases
            WHERE status = 'PENDING_PAYMENT' AND payment_result = 'SUCCEEDED'
            ORDER BY created_at
            LIMIT $1
            `,
            [limit],
        );
        return rows.map(toChargedPurchase);
    }

    /**
     * Locks one charged purchase for confirmation, re-checking its state under the lock. null means another
     * sweep holds it (`SKIP LOCKED`) or it was already confirmed.
     */
    async lockChargedPending(manager: EntityManager, purchaseId: string): Promise<ChargedPurchase | null> {
        const rows: ChargedPurchaseRow[] = await manager.query(
            `
            SELECT id, folio, channel, cashier_id, payment_reference
            FROM purchases
            WHERE id = $1 AND status = 'PENDING_PAYMENT' AND payment_result = 'SUCCEEDED'
            FOR UPDATE SKIP LOCKED
            `,
            [purchaseId],
        );
        return rows.length === 1 ? toChargedPurchase(rows[0]) : null;
    }

    /** Returns the ids that actually changed; the status guard keeps a settled purchase from expiring. */
    async markExpired(manager: EntityManager, purchaseIds: string[]): Promise<string[]> {
        const rows = await updateReturning<IdRow>(
            manager,
            `
            UPDATE purchases
            SET status = 'EXPIRED', updated_at = now()
            WHERE id = ANY($1::uuid[]) AND status = 'PENDING_PAYMENT' AND payment_result IS DISTINCT FROM 'SUCCEEDED'
            RETURNING id
            `,
            [purchaseIds],
        );
        return rows.map((row) => row.id);
    }

    /** Seats per tier held by the purchases, in ascending tier id (the global lock order). */
    async sumItemsByTier(manager: EntityManager, purchaseIds: string[]): Promise<TierQuantity[]> {
        const rows: TierQuantityRow[] = await manager.query(
            `
            SELECT tier_id, SUM(quantity)::int AS quantity
            FROM purchase_items
            WHERE purchase_id = ANY($1::uuid[])
            GROUP BY tier_id
            ORDER BY tier_id
            `,
            [purchaseIds],
        );
        return rows.map((row) => ({ tierId: row.tier_id, quantity: row.quantity }));
    }

    async findById(purchaseId: string): Promise<PurchaseRecord | null> {
        return this.load(`${SELECT_PURCHASE} ${WHERE_ID}`, [purchaseId]);
    }

    async findByIdempotencyKey(scope: string, key: string): Promise<PurchaseRecord | null> {
        return this.load(`${SELECT_PURCHASE} ${WHERE_IDEMPOTENCY}`, [scope, key]);
    }

    /**
     * Web purchases only: a point-of-sale purchase never matches, even when its folio and a buyer email are known.
     * Both values must already be normalized.
     */
    async findWebByFolioAndEmail(folio: string, email: string): Promise<PurchaseRecord | null> {
        return this.load(`${SELECT_PURCHASE} ${WHERE_WEB_FOLIO_AND_EMAIL}`, [folio, email]);
    }

    /** A point-of-sale purchase sold by this cashier; a web purchase or another cashier's sale never matches. */
    async findPosByFolioAndCashier(folio: string, cashierId: string): Promise<PurchaseRecord | null> {
        return this.load(`${SELECT_PURCHASE} ${WHERE_POS_FOLIO_AND_CASHIER}`, [folio, cashierId]);
    }

    private async load(sql: string, params: string[]): Promise<PurchaseRecord | null> {
        const purchases: PurchaseRow[] = await this.dataSource.query(sql, params);
        if (purchases.length === 0) {
            return null;
        }
        const [row] = purchases;
        const lines: PurchaseLineRow[] = await this.dataSource.query(
            `
            SELECT tt.code AS tier_code, tt.name AS tier_name, pi.quantity, pi.unit_price_cents, pi.subtotal_cents
            FROM purchase_items pi
            JOIN ticket_tiers tt ON tt.id = pi.tier_id
            WHERE pi.purchase_id = $1
            ORDER BY tt.code
            `,
            [row.id],
        );
        const tickets: TicketRow[] = await this.dataSource.query(
            `
            SELECT tk.code, tt.code AS tier_code
            FROM tickets tk
            JOIN purchase_items pi ON pi.id = tk.purchase_item_id
            JOIN ticket_tiers tt ON tt.id = pi.tier_id
            WHERE pi.purchase_id = $1
            ORDER BY tt.code, tk.code
            `,
            [row.id],
        );
        return {
            id: row.id,
            folio: row.folio,
            status: row.status,
            channel: row.channel,
            cashier:
                row.cashier_id === null || row.cashier_name === null
                    ? null
                    : { id: row.cashier_id, name: row.cashier_name },
            trip: {
                id: row.trip_id,
                origin: row.trip_origin,
                destination: row.trip_destination,
                departureAt: row.trip_departure_at,
            },
            buyerName: row.buyer_name,
            buyerEmail: row.buyer_email,
            totalCents: row.total_cents,
            currency: row.currency,
            requestHash: row.request_hash,
            paymentResult: row.payment_result,
            createdAt: row.created_at,
            confirmedAt: row.confirmed_at,
            expiresAt: row.expires_at,
            items: lines.map((line) => ({
                tierCode: line.tier_code,
                tierName: line.tier_name,
                quantity: line.quantity,
                unitPriceCents: line.unit_price_cents,
                subtotalCents: line.subtotal_cents,
            })),
            tickets: tickets.map((ticket) => ({ code: ticket.code, tierCode: ticket.tier_code })),
        };
    }
}

function toChargedPurchase(row: ChargedPurchaseRow): ChargedPurchase {
    return {
        id: row.id,
        folio: row.folio,
        channel: row.channel,
        cashierId: row.cashier_id,
        reference: row.payment_reference,
    };
}
