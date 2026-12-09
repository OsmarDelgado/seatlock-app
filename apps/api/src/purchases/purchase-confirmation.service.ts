import { Injectable } from '@nestjs/common';
import type { EntityManager } from 'typeorm';
import { CodeGenerator } from '../common/crypto/code-generator.js';
import { DomainError, ErrorCode } from '../common/domain-error.js';
import { InventoryRepository } from './inventory.repository.js';
import { MAX_TICKET_CODE_ATTEMPTS } from './purchases.constants.js';
import { type PurchaseItemToSettle, PurchasesRepository } from './purchases.repository.js';

/**
 * The confirmation step of Transaction B (CLAUDE.md section 6): the purchase becomes CONFIRMED, its seats move from
 * reserved to sold and its tickets are issued. The purchase request and the charge finalization sweep both run it,
 * so a confirmation means the same thing whichever path completes it.
 */
@Injectable()
export class PurchaseConfirmationService {
    constructor(
        private readonly purchases: PurchasesRepository,
        private readonly inventory: InventoryRepository,
        private readonly codes: CodeGenerator,
    ) {}

    /**
     * Must run inside the caller's transaction. Returns false, having changed nothing, when the purchase is no
     * longer PENDING_PAYMENT (the status guard of `markConfirmed`); any other failure throws so the caller's
     * transaction rolls back as a whole.
     */
    async confirmInTransaction(manager: EntityManager, purchaseId: string, reference: string | null): Promise<boolean> {
        const updated = await this.purchases.markConfirmed(manager, purchaseId, reference);
        if (!updated) {
            return false;
        }
        const items = await this.purchases.findItemsToSettle(manager, purchaseId);
        for (const item of items) {
            await this.inventory.confirmSold(manager, item.tierId, item.quantity);
            await this.issueTickets(manager, item);
        }
        return true;
    }

    /** Issues `quantity` tickets for the item, drawing a new code when one is already taken. */
    private async issueTickets(manager: EntityManager, item: PurchaseItemToSettle): Promise<void> {
        for (let issued = 0; issued < item.quantity; issued += 1) {
            let stored = false;
            for (let attempt = 1; attempt <= MAX_TICKET_CODE_ATTEMPTS && !stored; attempt += 1) {
                stored = await this.purchases.insertTicket(manager, item.id, this.codes.generateTicketCode());
            }
            if (!stored) {
                throw new DomainError(ErrorCode.InternalError, 'The tickets could not be issued.');
            }
        }
    }
}
