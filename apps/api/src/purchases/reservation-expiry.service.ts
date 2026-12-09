import { Injectable, Logger } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { LogEvent } from '../common/log-events.js';
import { InventoryRepository } from './inventory.repository.js';
import { EXPIRY_BATCH_SIZE } from './purchases.constants.js';
import { PurchasesRepository } from './purchases.repository.js';

/**
 * Releases the seats of purchases whose reservation ran out (CLAUDE.md section 6, "Reservation expiry").
 * `ReservationExpiryJob` only calls `expireStale` on a timer; the logic lives here so tests call it directly.
 */
@Injectable()
export class ReservationExpiryService {
    private readonly logger = new Logger(ReservationExpiryService.name);

    constructor(
        private readonly dataSource: DataSource,
        private readonly purchases: PurchasesRepository,
        private readonly inventory: InventoryRepository,
    ) {}

    /**
     * Expires up to `EXPIRY_BATCH_SIZE` stale PENDING_PAYMENT purchases in ONE transaction and returns how many.
     * Rows another run already holds are skipped (`FOR UPDATE SKIP LOCKED`), so overlapping runs never release
     * the same seats twice. A purchase whose charge is still in flight loses the race by design: its settlement
     * is guarded by the status and answers 409 or 402 (ADR-015).
     */
    async expireStale(now: Date): Promise<number> {
        const expired = await this.dataSource.transaction('READ COMMITTED', async (manager) => {
            const stale = await this.purchases.lockStalePending(manager, now, EXPIRY_BATCH_SIZE);
            if (stale.length === 0) {
                return [];
            }
            const ids = stale.map((purchase) => purchase.id);
            const marked = await this.purchases.markExpired(manager, ids);
            // One release per tier in ascending tier id, for the whole batch: concurrent runs and purchases all
            // lock tiers in the same global order, so they cannot deadlock.
            for (const { tierId, quantity } of await this.purchases.sumItemsByTier(manager, marked)) {
                await this.inventory.release(manager, tierId, quantity);
            }
            return stale.filter((purchase) => marked.includes(purchase.id));
        });

        for (const purchase of expired) {
            this.logger.log({ event: LogEvent.ReservationExpired, purchaseId: purchase.id, folio: purchase.folio });
        }
        if (expired.length > 0) {
            this.logger.log({ event: LogEvent.ReservationExpiredBatch, count: expired.length });
        }
        return expired.length;
    }
}
