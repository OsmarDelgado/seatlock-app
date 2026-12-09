import { Injectable, Logger } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { LogEvent } from '../common/log-events.js';
import { PurchaseConfirmationService } from './purchase-confirmation.service.js';
import { EXPIRY_BATCH_SIZE } from './purchases.constants.js';
import { type ChargedPurchase, PurchasesRepository } from './purchases.repository.js';

/**
 * Completes the purchases whose charge succeeded but whose confirmation failed (CLAUDE.md section 6, "Deferred
 * confirmation"). `ReservationExpiryJob` calls `finalizeCharged` on a timer; tests call it directly.
 */
@Injectable()
export class ChargeFinalizationService {
    private readonly logger = new Logger(ChargeFinalizationService.name);

    constructor(
        private readonly dataSource: DataSource,
        private readonly purchases: PurchasesRepository,
        private readonly confirmation: PurchaseConfirmationService,
    ) {}

    /**
     * Confirms up to `EXPIRY_BATCH_SIZE` charged purchases and returns how many it confirmed. It confirms them
     * whatever their `expires_at`: the seats are still reserved and the customer paid, so expiry never applies.
     *
     * Each purchase gets its own short transaction that locks its row with `FOR UPDATE SKIP LOCKED`. One
     * transaction for the whole batch would hold every tier row it touched until the end, in the order of the
     * purchases rather than in tier id order, and could deadlock with a purchase request. Separate transactions
     * also make a failing purchase roll back alone, and the lock still keeps two sweeps from confirming the
     * same purchase (the second skips it, or finds it already confirmed). A failure is logged and skipped.
     */
    async finalizeCharged(): Promise<number> {
        const candidates = await this.purchases.findChargedPending(this.dataSource.manager, EXPIRY_BATCH_SIZE);
        let finalized = 0;
        for (const candidate of candidates) {
            try {
                const confirmed = await this.finalize(candidate.id);
                if (confirmed !== null) {
                    finalized += 1;
                    this.logger.log({
                        event: LogEvent.PurchaseFinalized,
                        purchaseId: confirmed.id,
                        folio: confirmed.folio,
                        channel: confirmed.channel,
                    });
                }
            } catch (error) {
                // Only the error type is logged: messages from the database layer may carry SQL.
                this.logger.error({
                    event: LogEvent.PurchaseFinalizationFailed,
                    purchaseId: candidate.id,
                    folio: candidate.folio,
                    errorType: error instanceof Error ? error.name : 'unknown',
                });
            }
        }
        return finalized;
    }

    private finalize(purchaseId: string): Promise<ChargedPurchase | null> {
        return this.dataSource.transaction('READ COMMITTED', async (manager) => {
            const locked = await this.purchases.lockChargedPending(manager, purchaseId);
            if (locked === null) {
                return null;
            }
            const confirmed = await this.confirmation.confirmInTransaction(manager, locked.id, locked.reference);
            return confirmed ? locked : null;
        });
    }
}
