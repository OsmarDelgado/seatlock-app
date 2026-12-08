import type { DataSource } from 'typeorm';
import { expect } from 'vitest';

interface InventoryMismatchRow {
    tier_id: string;
    reserved_count: number;
    expected_reserved: number;
    sold_count: number;
    expected_sold: number;
}

/**
 * Inventory invariant (CLAUDE.md section 4), per tier:
 * reserved_count = SUM(quantity) of PENDING_PAYMENT purchases and sold_count = SUM(quantity) of CONFIRMED ones.
 * The query returns only the tiers that break it.
 */
export const INVENTORY_INVARIANT_QUERY = `
    SELECT t.id AS tier_id,
           t.reserved_count,
           COALESCE(SUM(pi.quantity) FILTER (WHERE p.status = 'PENDING_PAYMENT'), 0)::int AS expected_reserved,
           t.sold_count,
           COALESCE(SUM(pi.quantity) FILTER (WHERE p.status = 'CONFIRMED'), 0)::int AS expected_sold
    FROM ticket_tiers t
    LEFT JOIN purchase_items pi ON pi.tier_id = t.id
    LEFT JOIN purchases p ON p.id = pi.purchase_id
    GROUP BY t.id
    HAVING t.reserved_count <> COALESCE(SUM(pi.quantity) FILTER (WHERE p.status = 'PENDING_PAYMENT'), 0)
        OR t.sold_count <> COALESCE(SUM(pi.quantity) FILTER (WHERE p.status = 'CONFIRMED'), 0)
`;

export async function assertInventoryInvariant(dataSource: DataSource): Promise<void> {
    const mismatches: InventoryMismatchRow[] = await dataSource.query(INVENTORY_INVARIANT_QUERY);
    expect(mismatches, 'tiers whose counters do not match their purchases').toEqual([]);
}
