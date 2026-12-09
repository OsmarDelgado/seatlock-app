import { randomUUID } from 'node:crypto';
import type { NestNodeApplication } from '@nestjs/platform-node';
import request from 'supertest';
import type { DataSource } from 'typeorm';

export type PurchaseBodyOverrides = Record<string, unknown>;

export const SUCCESS_TOKEN = 'tok_success';

/** A valid web purchase body for the trip; overrides replace whole top-level members. */
export function purchaseBody(tripId: string, overrides: PurchaseBodyOverrides = {}): Record<string, unknown> {
    return {
        tripId,
        items: [{ tierCode: 'GENERAL', quantity: 1 }],
        buyer: { name: 'Maria Lopez', email: 'Maria@Example.com' },
        payment: { token: SUCCESS_TOKEN },
        ...overrides,
    };
}

export function postPurchase(app: NestNodeApplication, body: unknown, key: string | null = randomUUID()): request.Test {
    const test = request(app.getHttpServer()).post('/api/purchases');
    if (key !== null) {
        void test.set('Idempotency-Key', key);
    }
    return test.send(body as object);
}

export interface TierCounters {
    code: string;
    reserved: number;
    sold: number;
}

export async function tierCounters(dataSource: DataSource, tripId: string): Promise<TierCounters[]> {
    const rows: { code: string; reserved_count: number; sold_count: number }[] = await dataSource.query(
        `SELECT code, reserved_count, sold_count FROM ticket_tiers WHERE trip_id = $1 ORDER BY code`,
        [tripId],
    );
    return rows.map((row) => ({ code: row.code, reserved: row.reserved_count, sold: row.sold_count }));
}

export async function countRows(dataSource: DataSource, table: 'purchases' | 'purchase_items' | 'tickets') {
    const rows: { total: number }[] = await dataSource.query(`SELECT count(*)::int AS total FROM ${table}`);
    return rows[0].total;
}

export function postLookup(app: NestNodeApplication, body: unknown): request.Test {
    return request(app.getHttpServer())
        .post('/api/purchases/lookup')
        .send(body as object);
}

export const POS_KEY_HEADER = 'X-POS-Key';

/** POST /api/pos/purchases; a null key or Idempotency-Key leaves the header out. */
export function postPosPurchase(
    app: NestNodeApplication,
    posKey: string | null,
    body: unknown,
    idempotencyKey: string | null = randomUUID(),
): request.Test {
    const test = request(app.getHttpServer()).post('/api/pos/purchases');
    if (posKey !== null) {
        void test.set(POS_KEY_HEADER, posKey);
    }
    if (idempotencyKey !== null) {
        void test.set('Idempotency-Key', idempotencyKey);
    }
    return test.send(body as object);
}

export function getPosPurchase(app: NestNodeApplication, posKey: string | null, folio: string): request.Test {
    const test = request(app.getHttpServer()).get(`/api/pos/purchases/${encodeURIComponent(folio)}`);
    if (posKey !== null) {
        void test.set(POS_KEY_HEADER, posKey);
    }
    return test;
}
