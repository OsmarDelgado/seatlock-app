import type { EntityManager } from 'typeorm';

/**
 * TypeORM answers `UPDATE ... RETURNING` with a `[rows, affectedCount]` pair (unlike INSERT and SELECT, which
 * answer the rows), so every UPDATE that reads its result goes through here and gets the rows alone.
 */
export async function updateReturning<Row>(manager: EntityManager, sql: string, params: unknown[]): Promise<Row[]> {
    const [rows]: [Row[], number] = await manager.query(sql, params);
    return rows;
}
