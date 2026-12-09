import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DataSource, type EntityManager } from 'typeorm';
import { CodeGenerator } from '../common/crypto/code-generator.js';
import { DomainError, ErrorCode } from '../common/domain-error.js';
import { LogEvent } from '../common/log-events.js';
import type { EnvironmentVariables } from '../config/env.validation.js';
import {
    type ChargeOutcome,
    ChargeResult,
    PAYMENT_GATEWAY,
    type PaymentGateway,
} from '../payments/payment-gateway.port.js';
import { isSalesOpen } from '../trips/sales-window.js';
import { PurchaseStatus, SalesChannel } from './entities/purchase.entity.js';
import { InventoryRepository, type TierRef } from './inventory.repository.js';
import { computeRequestHash, normalizeEmail } from './idempotency.js';
import { normalizeLookupEmail, normalizeLookupFolio } from './purchase-lookup.js';
import { PurchaseConfirmationService } from './purchase-confirmation.service.js';
import { PricingService } from './pricing.service.js';
import { type PurchaseOutcome } from './purchase-outcome.js';
import { assertPurchaseLimits } from './purchase-limits.js';
import {
    cashierIdOf,
    idempotencyScopeOf,
    locationOf,
    type PosSeller,
    type PurchaseSeller,
    type WebSeller,
} from './purchase-seller.js';
import { type PurchaseRepresentation, toPurchaseRepresentation } from './purchase-representation.js';
import {
    IDEMPOTENT_REPLAYED_HEADER,
    IN_USE_RETRY_AFTER_SECONDS,
    MAX_FOLIO_ATTEMPTS,
    RETRY_AFTER_HEADER,
} from './purchases.constants.js';
import { PurchasesRepository, type PurchaseRecord } from './purchases.repository.js';
import { withTimeout } from './with-timeout.js';

export interface Buyer {
    name: string;
    email: string;
}

interface PurchaseRequest {
    idempotencyKey: string;
    requestId: string;
    tripId: string;
    items: { tierCode: string; quantity: number }[];
    paymentToken: string;
}

/**
 * A validated purchase request, independent of how it arrived (the controller maps the DTO into it).
 * The seller comes from the server, never from the body. The web channel must name a buyer (its lookup needs the
 * email); a point-of-sale sale may be anonymous.
 */
export type CreatePurchaseCommand = PurchaseRequest &
    ({ seller: WebSeller; buyer: Buyer } | { seller: PosSeller; buyer: Buyer | null });

export interface FindPosPurchaseCommand {
    requestId: string;
    folio: string;
    cashierId: string;
}

export interface LookupPurchaseCommand {
    requestId: string;
    folio: string;
    email: string;
}

/** The purchase created by Transaction A, waiting for its charge. */
interface ReservedPurchase {
    id: string;
    folio: string;
    totalCents: number;
    currency: string;
}

interface LogContext {
    requestId: string;
    purchaseId: string;
    folio: string;
    channel: SalesChannel;
    cashierId?: string;
}

@Injectable()
export class PurchasesService {
    private readonly logger = new Logger(PurchasesService.name);

    constructor(
        private readonly dataSource: DataSource,
        private readonly config: ConfigService<EnvironmentVariables, true>,
        private readonly purchases: PurchasesRepository,
        private readonly inventory: InventoryRepository,
        private readonly pricing: PricingService,
        private readonly codes: CodeGenerator,
        private readonly confirmation: PurchaseConfirmationService,
        @Inject(PAYMENT_GATEWAY) private readonly gateway: PaymentGateway,
    ) {}

    /** The one purchase flow of both channels: only the seller (scope, cashier) and the optional buyer differ. */
    async createPurchase(command: CreatePurchaseCommand): Promise<PurchaseOutcome> {
        assertPurchaseLimits(command.items, {
            maxItems: this.config.get('MAX_ITEMS_PER_PURCHASE', { infer: true }),
            maxTickets: this.config.get('MAX_TICKETS_PER_PURCHASE', { infer: true }),
        });
        const requestHash = computeRequestHash({
            scope: idempotencyScopeOf(command.seller),
            tripId: command.tripId,
            items: command.items,
            buyer: command.buyer,
            paymentToken: command.paymentToken,
        });

        const reserved = await this.dataSource.transaction('READ COMMITTED', (manager) =>
            this.reserve(manager, command, requestHash),
        );
        if (reserved === null) {
            return this.resolveExisting(command, requestHash);
        }

        const context: LogContext = {
            requestId: command.requestId,
            purchaseId: reserved.id,
            folio: reserved.folio,
            ...sellerLogFields(command.seller),
        };
        const outcome = await this.charge(reserved, command.paymentToken);
        return this.settle(reserved, outcome, context, command.seller);
    }

    /**
     * Finds a web purchase by folio and buyer email. An unknown folio and a wrong email are the same 404, so
     * the endpoint cannot be used to learn which folios exist.
     */
    async lookup(command: LookupPurchaseCommand): Promise<PurchaseRepresentation> {
        const folio = normalizeLookupFolio(command.folio);
        const record = await this.purchases.findWebByFolioAndEmail(folio, normalizeLookupEmail(command.email));
        if (record === null) {
            throw new DomainError(ErrorCode.PurchaseNotFound, 'The purchase was not found.');
        }
        this.logger.log({ event: LogEvent.PurchaseLookup, requestId: command.requestId, folio: record.folio });
        return toPurchaseRepresentation(record);
    }

    /**
     * Reads back a sale of the authenticated cashier. A cashier must see neither web buyers' data nor another
     * cashier's sales, so every other case is the same 404 as an unknown folio.
     */
    async findPosPurchase(command: FindPosPurchaseCommand): Promise<PurchaseRepresentation> {
        const record = await this.purchases.findPosByFolioAndCashier(
            normalizeLookupFolio(command.folio),
            command.cashierId,
        );
        if (record === null) {
            throw new DomainError(ErrorCode.PurchaseNotFound, 'The purchase was not found.');
        }
        this.logger.log({
            event: LogEvent.PurchaseLookup,
            requestId: command.requestId,
            folio: record.folio,
            channel: SalesChannel.Pos,
            cashierId: command.cashierId,
        });
        return toPurchaseRepresentation(record);
    }

    // ---- Transaction A -------------------------------------------------------------------------------

    private async reserve(
        manager: EntityManager,
        command: CreatePurchaseCommand,
        requestHash: string,
    ): Promise<ReservedPurchase | null> {
        // The trip must exist before the INSERT: its foreign key would otherwise fail with a 500.
        const trip = await this.inventory.findTripForSale(manager, command.tripId);
        if (trip === null) {
            throw new DomainError(ErrorCode.TripNotFound, 'The trip does not exist.');
        }

        const inserted = await this.insertPending(manager, command, requestHash);
        if (inserted === null) {
            return null;
        }

        // Sales window against the database clock, the same clock that stamps `expires_at`.
        const open = isSalesOpen({
            departureAt: trip.departureAt,
            status: trip.status,
            now: trip.databaseNow,
            cutoffMinutes: this.config.get('SALES_CUTOFF_MINUTES', { infer: true }),
        });
        if (!open) {
            throw new DomainError(ErrorCode.TripNotOnSale, 'The trip is not on sale.');
        }

        const tiers = await this.resolveTiers(manager, command);
        // Ascending tier id is the global lock order: concurrent multi-tier purchases cannot deadlock.
        const requested = tiers.sort((left, right) => compareIds(left.tier.id, right.tier.id));
        const lines = [];
        for (const { tier, quantity } of requested) {
            const reserved = await this.inventory.reserve(manager, command.tripId, tier.id, quantity);
            if (reserved === null) {
                throw new DomainError(ErrorCode.InsufficientCapacity, `Not enough seats left in tier ${tier.code}.`);
            }
            lines.push({ tierId: tier.id, quantity, unitPriceCents: reserved.priceCents, currency: reserved.currency });
        }

        const currency = lines[0].currency;
        if (lines.some((line) => line.currency !== currency)) {
            throw new Error('The tiers of one trip must share a currency');
        }
        const quote = this.pricing.price(lines);
        for (const line of quote.lines) {
            await this.purchases.insertItem(manager, {
                purchaseId: inserted.id,
                tierId: line.tierId,
                quantity: line.quantity,
                unitPriceCents: line.unitPriceCents,
                subtotalCents: line.subtotalCents,
            });
        }
        await this.purchases.setTotal(manager, inserted.id, quote.totalCents, currency);
        return { id: inserted.id, folio: inserted.folio, totalCents: quote.totalCents, currency };
    }

    /** Inserts the purchase, drawing a new folio (up to 3 times) when the generated one already exists. */
    private async insertPending(
        manager: EntityManager,
        command: CreatePurchaseCommand,
        requestHash: string,
    ): Promise<{ id: string; folio: string } | null> {
        for (let attempt = 1; attempt <= MAX_FOLIO_ATTEMPTS; attempt += 1) {
            const folio = this.codes.generateFolio();
            const result = await this.purchases.insertPending(manager, {
                folio,
                tripId: command.tripId,
                channel: command.seller.channel,
                cashierId: cashierIdOf(command.seller),
                buyerName: command.buyer?.name ?? null,
                buyerEmail: command.buyer === null ? null : normalizeEmail(command.buyer.email),
                currency: this.config.get('DEFAULT_CURRENCY', { infer: true }),
                idempotencyScope: idempotencyScopeOf(command.seller),
                idempotencyKey: command.idempotencyKey,
                requestHash,
                ttlSeconds: this.config.get('RESERVATION_TTL_SECONDS', { infer: true }),
            });
            if (result.kind === 'inserted') {
                return { id: result.id, folio };
            }
            if (result.kind === 'idempotency_conflict') {
                return null;
            }
            this.logger.warn({ event: LogEvent.PurchaseFolioCollision, requestId: command.requestId, attempt });
        }
        throw new DomainError(ErrorCode.InternalError, 'The purchase could not be created.');
    }

    private async resolveTiers(
        manager: EntityManager,
        command: CreatePurchaseCommand,
    ): Promise<{ tier: TierRef; quantity: number }[]> {
        const found = await this.inventory.findTiersByCode(
            manager,
            command.tripId,
            command.items.map((item) => item.tierCode),
        );
        return command.items.map((item) => {
            const tier = found.find((candidate) => candidate.code === item.tierCode);
            if (tier === undefined) {
                throw new DomainError(
                    ErrorCode.TierNotFound,
                    `The tier ${item.tierCode} does not exist for this trip.`,
                );
            }
            return { tier, quantity: item.quantity };
        });
    }

    // ---- Idempotency resolution (the INSERT did not insert) -----------------------------------------

    /**
     * Answers a repeated Idempotency-Key from the stored purchase. The request hash is compared first, and
     * nothing on this path ever reaches the payment gateway: a replay can never charge again.
     */
    private async resolveExisting(command: CreatePurchaseCommand, requestHash: string): Promise<PurchaseOutcome> {
        const existing = await this.purchases.findByIdempotencyKey(
            idempotencyScopeOf(command.seller),
            command.idempotencyKey,
        );
        // The conflicting row can vanish between the INSERT and this read (the first request rolled back).
        if (existing === null) {
            throw keyInUse();
        }
        if (existing.requestHash !== requestHash) {
            throw new DomainError(
                ErrorCode.IdempotencyKeyReused,
                'This Idempotency-Key was already used with a different request.',
            );
        }
        if (isStillCharging(existing)) {
            throw keyInUse();
        }
        this.logger.log({
            event: LogEvent.PurchaseReplayed,
            requestId: command.requestId,
            purchaseId: existing.id,
            folio: existing.folio,
            ...sellerLogFields(command.seller),
        });
        return this.replay(existing, command.seller);
    }

    private replay(existing: PurchaseRecord, seller: PurchaseSeller): PurchaseOutcome {
        const replayHeaders = { [IDEMPOTENT_REPLAYED_HEADER]: 'true' };
        switch (existing.status) {
            case PurchaseStatus.Confirmed:
                return outcomeOf(201, true, existing, seller);
            case PurchaseStatus.PendingPayment:
                return outcomeOf(202, true, existing, seller);
            case PurchaseStatus.PaymentFailed:
                throw new DomainError(
                    ErrorCode.PaymentDeclined,
                    'The payment was declined.',
                    { folio: existing.folio, purchaseStatus: existing.status },
                    replayHeaders,
                );
            case PurchaseStatus.Expired:
                throw new DomainError(
                    ErrorCode.PurchaseExpired,
                    'The reservation expired before the payment was confirmed.',
                    { folio: existing.folio },
                    replayHeaders,
                );
        }
    }

    // ---- Charge: never inside a transaction ----------------------------------------------------------

    /** A timeout or a thrown error means the outcome is unknown, never that the charge failed. */
    private async charge(reserved: ReservedPurchase, token: string): Promise<ChargeOutcome> {
        try {
            return await withTimeout(
                this.gateway.charge({
                    amountCents: reserved.totalCents,
                    currency: reserved.currency,
                    idempotencyKey: `purchase:${reserved.id}`,
                    token,
                }),
                this.config.get('PAYMENT_TIMEOUT_MS', { infer: true }),
            );
        } catch {
            return { result: ChargeResult.Unknown };
        }
    }

    // ---- Transaction B -------------------------------------------------------------------------------

    private settle(
        reserved: ReservedPurchase,
        outcome: ChargeOutcome,
        context: LogContext,
        seller: PurchaseSeller,
    ): Promise<PurchaseOutcome> {
        switch (outcome.result) {
            case ChargeResult.Succeeded:
                return this.confirm(reserved, outcome, context, seller);
            case ChargeResult.Declined:
                return this.decline(reserved, context);
            case ChargeResult.Unknown:
                return this.holdUnknown(reserved, context, seller);
        }
    }

    private async confirm(
        reserved: ReservedPurchase,
        outcome: ChargeOutcome,
        context: LogContext,
        seller: PurchaseSeller,
    ): Promise<PurchaseOutcome> {
        const reference = outcome.reference ?? null;
        let confirmed: boolean;
        try {
            confirmed = await this.dataSource.transaction('READ COMMITTED', async (manager) => {
                if (await this.confirmation.confirmInTransaction(manager, reserved.id, reference)) {
                    return true;
                }
                await this.purchases.markRefundRequired(manager, reserved.id, reference);
                return false;
            });
        } catch (error) {
            return this.deferConfirmation(reserved, reference, context, seller, error);
        }

        if (!confirmed) {
            return this.rejectLateCharge(reserved, context);
        }
        this.logger.log({ event: LogEvent.PurchaseConfirmed, ...context });
        return outcomeOf(201, false, await this.loadRecord(reserved.id), seller);
    }

    /**
     * Transaction B failed after the gateway took the money. The charge is recorded with one autocommit statement
     * outside the failed transaction and the purchase stays PENDING_PAYMENT with its seats reserved: the customer
     * gets a 202 and the finalization sweep confirms it later. Only when even that record fails is the original
     * error rethrown (a 500) and the charge logged for manual reconciliation by its gateway key.
     */
    private async deferConfirmation(
        reserved: ReservedPurchase,
        reference: string | null,
        context: LogContext,
        seller: PurchaseSeller,
        cause: unknown,
    ): Promise<PurchaseOutcome> {
        let recorded: boolean;
        try {
            recorded = await this.purchases.recordSucceededCharge(this.dataSource.manager, reserved.id, reference);
        } catch {
            this.logger.error({ event: LogEvent.PurchaseChargeUnrecorded, ...context });
            throw cause;
        }
        if (!recorded) {
            return this.resolveUnrecordedCharge(reserved, reference, context, seller);
        }
        this.logger.warn({
            event: LogEvent.PurchaseConfirmationDeferred,
            ...context,
            errorType: errorTypeOf(cause),
        });
        return outcomeOf(202, false, await this.loadRecord(reserved.id), seller);
    }

    /**
     * The guarded UPDATE that records the charge matched no PENDING_PAYMENT row, so the purchase is no longer what
     * Transaction B left it as. The real status decides, because a failed request does not mean a failed commit:
     * - CONFIRMED: Transaction B committed and only its acknowledgement was lost (a connection dropped after
     *   COMMIT). The purchase is complete, so the answer is the 201 it would have been.
     * - PENDING_PAYMENT: another writer already recorded the payment; the finalization sweep completes it (202).
     * - EXPIRED: the expiry job released the seats first, the late-charge case.
     * - Anything else (PAYMENT_FAILED) cannot hold a successful charge: it is flagged for refund like a late
     *   charge, so no customer is told "confirmed" without tickets and the money is never forgotten.
     */
    private async resolveUnrecordedCharge(
        reserved: ReservedPurchase,
        reference: string | null,
        context: LogContext,
        seller: PurchaseSeller,
    ): Promise<PurchaseOutcome> {
        const current = await this.loadRecord(reserved.id);
        switch (current.status) {
            case PurchaseStatus.Confirmed:
                this.logger.log({ event: LogEvent.PurchaseConfirmed, ...context });
                return outcomeOf(201, false, current, seller);
            case PurchaseStatus.PendingPayment:
                this.logger.warn({ event: LogEvent.PurchaseConfirmationDeferred, ...context });
                return outcomeOf(202, false, current, seller);
            case PurchaseStatus.Expired:
            case PurchaseStatus.PaymentFailed:
                await this.purchases.markRefundRequired(this.dataSource.manager, reserved.id, reference);
                return this.rejectLateCharge(reserved, context);
        }
    }

    /**
     * The money was taken but the purchase cannot be confirmed: logs the refund-required event and answers 409.
     * It sets nothing itself: callers record the refund flag first (see `markRefundRequired`).
     */
    private rejectLateCharge(reserved: ReservedPurchase, context: LogContext): never {
        this.logger.warn({ event: LogEvent.PurchaseRefundRequired, ...context, code: ErrorCode.PurchaseExpired });
        throw new DomainError(ErrorCode.PurchaseExpired, 'The reservation expired before the payment was confirmed.', {
            folio: reserved.folio,
        });
    }

    private async decline(reserved: ReservedPurchase, context: LogContext): Promise<PurchaseOutcome> {
        const failed = await this.dataSource.transaction('READ COMMITTED', async (manager) => {
            const updated = await this.purchases.markPaymentFailed(manager, reserved.id);
            if (updated) {
                const items = await this.purchases.findItemsToSettle(manager, reserved.id);
                for (const item of items) {
                    await this.inventory.release(manager, item.tierId, item.quantity);
                }
            }
            return updated;
        });
        // When the expiry job got there first it already released the reservation.
        const purchaseStatus = failed ? PurchaseStatus.PaymentFailed : PurchaseStatus.Expired;
        this.logger.log({ event: LogEvent.PurchaseDeclined, ...context, code: ErrorCode.PaymentDeclined });
        throw new DomainError(ErrorCode.PaymentDeclined, 'The payment was declined.', {
            folio: reserved.folio,
            purchaseStatus,
        });
    }

    private async holdUnknown(
        reserved: ReservedPurchase,
        context: LogContext,
        seller: PurchaseSeller,
    ): Promise<PurchaseOutcome> {
        const recorded = await this.purchases.markPaymentUnknown(this.dataSource.manager, reserved.id);
        if (!recorded) {
            throw new DomainError(
                ErrorCode.PurchaseExpired,
                'The reservation expired before the payment was confirmed.',
                {
                    folio: reserved.folio,
                },
            );
        }
        this.logger.warn({ event: LogEvent.PurchasePaymentUnknown, ...context });
        return outcomeOf(202, false, await this.loadRecord(reserved.id), seller);
    }

    private async loadRecord(purchaseId: string): Promise<PurchaseRecord> {
        const record = await this.purchases.findById(purchaseId);
        if (record === null) {
            throw new Error('A purchase that was just written could not be read back');
        }
        return record;
    }
}

function outcomeOf(
    status: PurchaseOutcome['status'],
    replayed: boolean,
    record: PurchaseRecord,
    seller: PurchaseSeller,
): PurchaseOutcome {
    return {
        status,
        replayed,
        purchase: toPurchaseRepresentation(record),
        location: locationOf(seller, record.folio),
    };
}

/** The channel and cashier id are safe to log; the key, the email and the payment token never are. */
function sellerLogFields(seller: PurchaseSeller): { channel: SalesChannel; cashierId?: string } {
    const cashierId = cashierIdOf(seller);
    return cashierId === null ? { channel: seller.channel } : { channel: seller.channel, cashierId };
}

/** Only the error type is logged: messages from the database layer may carry SQL. */
function errorTypeOf(error: unknown): string {
    return error instanceof Error ? error.name : 'unknown';
}

function keyInUse(): DomainError {
    return new DomainError(
        ErrorCode.IdempotencyKeyInUse,
        'A request with this Idempotency-Key is still being processed.',
        {},
        { [RETRY_AFTER_HEADER]: IN_USE_RETRY_AFTER_SECONDS },
    );
}

/** Another request owns the key and has not recorded a payment result yet (it is still between A and B). */
function isStillCharging(purchase: PurchaseRecord): boolean {
    return purchase.status === PurchaseStatus.PendingPayment && purchase.paymentResult === null;
}

function compareIds(left: string, right: string): number {
    if (left === right) {
        return 0;
    }
    return left < right ? -1 : 1;
}
