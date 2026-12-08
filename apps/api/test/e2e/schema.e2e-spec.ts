import { randomUUID } from 'node:crypto';
import type { DataSource } from 'typeorm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestDataSource, expectPgError } from '../helpers/database.js';

const CHECK_VIOLATION = '23514';
const UNIQUE_VIOLATION = '23505';

interface IdRow {
    id: string;
}

interface TableNameRow {
    table_name: string;
}

interface PurchaseOverrides {
    folio?: string;
    channel?: 'WEB' | 'POS';
    cashierId?: string | null;
    buyerEmail?: string | null;
    status?: 'PENDING_PAYMENT' | 'CONFIRMED';
    confirmedAt?: Date | null;
    idempotencyScope?: string;
    idempotencyKey?: string;
}

const APPLICATION_TABLES = ['cashiers', 'purchase_items', 'purchases', 'ticket_tiers', 'tickets', 'trips'];

describe('database schema', () => {
    let dataSource: DataSource;
    let tripId: string;
    let tierId: string;
    let cashierId: string;
    let folioSequence = 0;

    async function insertId(sql: string, parameters: unknown[]): Promise<string> {
        const rows: IdRow[] = await dataSource.query(sql, parameters);
        return rows[0].id;
    }

    function nextFolio(): string {
        folioSequence += 1;
        return `SLK-TEST-${String(folioSequence).padStart(4, '0')}`;
    }

    function insertTrip(origin: string, destination: string): Promise<string> {
        return insertId(
            `INSERT INTO trips (origin, destination, departure_at) VALUES ($1, $2, now() + interval '1 day') RETURNING id`,
            [origin, destination],
        );
    }

    function insertTier(code: string, capacity: number, reserved = 0, sold = 0): Promise<string> {
        return insertId(
            `INSERT INTO ticket_tiers (trip_id, code, name, price_cents, capacity, reserved_count, sold_count)
             VALUES ($1, $2, $3, 45000, $4, $5, $6) RETURNING id`,
            [tripId, code, `Tier ${code}`, capacity, reserved, sold],
        );
    }

    function insertPurchase(overrides: PurchaseOverrides = {}): Promise<string> {
        const channel = overrides.channel ?? 'WEB';
        return insertId(
            `INSERT INTO purchases (folio, trip_id, channel, cashier_id, buyer_name, buyer_email, status, total_cents,
                 currency, idempotency_scope, idempotency_key, request_hash, expires_at, confirmed_at)
             VALUES ($1, $2, $3, $4, 'Ana Buyer', $5, $6, 0, 'MXN', $7, $8, $9, now() + interval '10 minutes', $10)
             RETURNING id`,
            [
                overrides.folio ?? nextFolio(),
                tripId,
                channel,
                overrides.cashierId ?? null,
                overrides.buyerEmail === undefined ? 'ana@example.com' : overrides.buyerEmail,
                overrides.status ?? 'PENDING_PAYMENT',
                overrides.idempotencyScope ?? 'web',
                overrides.idempotencyKey ?? randomUUID(),
                'a'.repeat(64),
                overrides.confirmedAt ?? null,
            ],
        );
    }

    function insertItem(purchaseId: string, quantity: number, unitPrice: number, subtotal: number): Promise<string> {
        return insertId(
            `INSERT INTO purchase_items (purchase_id, tier_id, quantity, unit_price_cents, subtotal_cents)
             VALUES ($1, $2, $3, $4, $5) RETURNING id`,
            [purchaseId, tierId, quantity, unitPrice, subtotal],
        );
    }

    beforeAll(async () => {
        dataSource = await createTestDataSource();
        tripId = await insertTrip('Ciudad de México', 'Guadalajara');
        tierId = await insertTier('GENERAL', 2);
        cashierId = await insertId(`INSERT INTO cashiers (name, api_key_hash) VALUES ($1, $2) RETURNING id`, [
            'Test cashier',
            'b'.repeat(64),
        ]);
    });

    afterAll(async () => {
        await dataSource.destroy();
    });

    describe('accepts valid rows', () => {
        it('stores a trip, tier, cashier, purchase, item and ticket with their defaults', async () => {
            const purchaseId = await insertPurchase({ status: 'CONFIRMED', confirmedAt: new Date() });
            const itemId = await insertItem(purchaseId, 2, 45000, 90000);
            const ticketId = await insertId(
                `INSERT INTO tickets (purchase_item_id, code) VALUES ($1, 'ABCDEFGHJKMNPQRS') RETURNING id`,
                [itemId],
            );

            expect(ticketId).toMatch(/^[0-9a-f-]{36}$/);
            const tiers: { currency: string; reserved_count: number; sold_count: number }[] = await dataSource.query(
                'SELECT currency, reserved_count, sold_count FROM ticket_tiers WHERE id = $1',
                [tierId],
            );
            expect(tiers[0]).toEqual({ currency: 'MXN', reserved_count: 0, sold_count: 0 });
        });

        it('accepts an anonymous POS purchase with a cashier', async () => {
            await expect(insertPurchase({ channel: 'POS', cashierId, buyerEmail: null })).resolves.toBeTypeOf('string');
        });
    });

    describe('rejects invalid rows', () => {
        it('rejects reserved plus sold above capacity', async () => {
            await expectPgError(
                dataSource.query('UPDATE ticket_tiers SET reserved_count = 2, sold_count = 1 WHERE id = $1', [tierId]),
                CHECK_VIOLATION,
                'ticket_tiers_capacity_check',
            );
        });

        it('rejects a trip whose origin equals its destination', async () => {
            await expectPgError(
                insertTrip('Querétaro', 'Querétaro'),
                CHECK_VIOLATION,
                'trips_origin_destination_check',
            );
        });

        it('rejects a POS purchase without a cashier', async () => {
            await expectPgError(
                insertPurchase({ channel: 'POS', cashierId: null }),
                CHECK_VIOLATION,
                'purchases_pos_cashier_check',
            );
        });

        it('rejects a WEB purchase without a buyer email', async () => {
            await expectPgError(
                insertPurchase({ buyerEmail: null }),
                CHECK_VIOLATION,
                'purchases_web_buyer_email_check',
            );
        });

        it('rejects a CONFIRMED purchase without confirmed_at', async () => {
            await expectPgError(
                insertPurchase({ status: 'CONFIRMED' }),
                CHECK_VIOLATION,
                'purchases_confirmed_at_check',
            );
        });

        it('rejects an item with quantity 0', async () => {
            const purchaseId = await insertPurchase();
            await expectPgError(insertItem(purchaseId, 0, 45000, 0), CHECK_VIOLATION, 'purchase_items_quantity_check');
        });

        it('rejects an item whose subtotal does not match quantity times unit price', async () => {
            const purchaseId = await insertPurchase();
            await expectPgError(
                insertItem(purchaseId, 2, 45000, 80000),
                CHECK_VIOLATION,
                'purchase_items_subtotal_check',
            );
        });

        it('rejects a duplicate folio', async () => {
            const folio = nextFolio();
            await insertPurchase({ folio });
            await expectPgError(insertPurchase({ folio }), UNIQUE_VIOLATION, 'purchases_folio_key');
        });

        it('rejects a duplicate idempotency scope and key', async () => {
            const idempotencyKey = randomUUID();
            await insertPurchase({ idempotencyKey });
            await expectPgError(
                insertPurchase({ idempotencyKey }),
                UNIQUE_VIOLATION,
                'purchases_idempotency_scope_key_key',
            );
        });

        it('accepts the same idempotency key under a different scope', async () => {
            const idempotencyKey = randomUUID();
            await insertPurchase({ idempotencyKey });
            await expect(
                insertPurchase({ idempotencyKey, idempotencyScope: `pos:${cashierId}`, channel: 'POS', cashierId }),
            ).resolves.toBeTypeOf('string');
        });

        it('rejects a duplicate tier code on the same trip', async () => {
            await expectPgError(insertTier('GENERAL', 10), UNIQUE_VIOLATION, 'ticket_tiers_trip_id_code_key');
        });
    });

    describe('migration', () => {
        it('reverts and reapplies cleanly', async () => {
            await dataSource.undoLastMigration({ transaction: 'each' });
            const afterDown: TableNameRow[] = await dataSource.query(
                `SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND table_name <> 'migrations'`,
            );
            expect(afterDown).toEqual([]);

            const applied = await dataSource.runMigrations({ transaction: 'each' });
            expect(applied).toHaveLength(1);
            const afterUp: TableNameRow[] = await dataSource.query(
                `SELECT table_name FROM information_schema.tables
                 WHERE table_schema = 'public' AND table_name <> 'migrations' ORDER BY table_name`,
            );
            expect(afterUp.map((row) => row.table_name)).toEqual(APPLICATION_TABLES);
        });
    });
});
