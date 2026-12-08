import type { DataSource } from 'typeorm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Cashier } from '../../src/auth/cashier.entity.js';
import { PurchaseItem } from '../../src/purchases/entities/purchase-item.entity.js';
import { Purchase } from '../../src/purchases/entities/purchase.entity.js';
import { Ticket } from '../../src/purchases/entities/ticket.entity.js';
import { TicketTier } from '../../src/trips/entities/ticket-tier.entity.js';
import { Trip } from '../../src/trips/entities/trip.entity.js';
import { createTestDataSource } from '../helpers/database.js';

describe('entity mapping', () => {
    let dataSource: DataSource;

    beforeAll(async () => {
        dataSource = await createTestDataSource();
    });

    afterAll(async () => {
        await dataSource.destroy();
    });

    it('saves and reloads one row per entity through repositories', async () => {
        const departureAt = new Date(Date.now() + 86_400_000);
        const trip = await dataSource.getRepository(Trip).save({
            origin: 'Ciudad de México',
            destination: 'Querétaro',
            departureAt,
        });
        const tier = await dataSource.getRepository(TicketTier).save({
            tripId: trip.id,
            code: 'GENERAL',
            name: 'General',
            priceCents: 32000,
            capacity: 40,
        });
        const cashier = await dataSource.getRepository(Cashier).save({
            name: 'Entity cashier',
            apiKeyHash: 'c'.repeat(64),
        });
        const purchase = await dataSource.getRepository(Purchase).save({
            folio: 'SLK-ENTI-TYMA-PPNG',
            tripId: trip.id,
            channel: 'POS',
            cashierId: cashier.id,
            status: 'CONFIRMED',
            totalCents: 64000,
            currency: 'MXN',
            idempotencyScope: `pos:${cashier.id}`,
            idempotencyKey: '4c8e7a3e-62a4-4a52-9b8e-0f0a5d1c2b3a',
            requestHash: 'd'.repeat(64),
            paymentResult: 'SUCCEEDED',
            paymentReference: 'mock_ref_1',
            expiresAt: new Date(Date.now() + 600_000),
            confirmedAt: new Date(),
        });
        const item = await dataSource.getRepository(PurchaseItem).save({
            purchaseId: purchase.id,
            tierId: tier.id,
            quantity: 2,
            unitPriceCents: 32000,
            subtotalCents: 64000,
        });
        await dataSource.getRepository(Ticket).save({ purchaseItemId: item.id, code: 'ENTITYTICKET0001' });

        const reloaded = await dataSource.getRepository(Purchase).findOneOrFail({
            where: { id: purchase.id },
            relations: { trip: { tiers: true }, cashier: true, items: { tier: true, tickets: true } },
        });

        expect(reloaded.trip.departureAt).toEqual(departureAt);
        expect(reloaded.trip.status).toBe('SCHEDULED');
        expect(reloaded.trip.tiers[0]).toMatchObject({ currency: 'MXN', reservedCount: 0, soldCount: 0 });
        expect(reloaded.cashier).toMatchObject({ name: 'Entity cashier', active: true });
        expect(reloaded).toMatchObject({ channel: 'POS', refundRequired: false, buyerEmail: null });
        expect(reloaded.updatedAt).toBeInstanceOf(Date);
        expect(reloaded.items[0]).toMatchObject({ quantity: 2, subtotalCents: 64000 });
        expect(reloaded.items[0].tier.code).toBe('GENERAL');
        expect(reloaded.items[0].tickets[0].issuedAt).toBeInstanceOf(Date);
    });
});
