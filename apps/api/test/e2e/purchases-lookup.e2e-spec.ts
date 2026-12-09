import type { NestNodeApplication } from '@nestjs/platform-node';
import type { DataSource } from 'typeorm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { assertInventoryInvariant } from '../helpers/assert-inventory-invariant.js';
import { createTestApp } from '../helpers/create-test-app.js';
import { createTestDataSource, truncateAllTables } from '../helpers/database.js';
import { insertTripWithTiers, minutesFromNow } from '../helpers/fixtures.js';
import { postLookup, postPurchase, purchaseBody } from '../helpers/purchases.js';

const BUYER_EMAIL = 'Maria@Example.com';
const UNKNOWN_FOLIO = 'SLK-0000-0000-0000';

interface LookupBody {
    folio: string;
    status: string;
    buyer: { name: string; email: string } | null;
    tickets?: { code: string; tierCode: string }[];
}

describe('POST /api/purchases/lookup', () => {
    let app: NestNodeApplication;
    let dataSource: DataSource;
    let tripId: string;

    beforeAll(async () => {
        app = await createTestApp();
        dataSource = await createTestDataSource();
    });

    beforeEach(async () => {
        await truncateAllTables(dataSource);
        tripId = await insertTripWithTiers(dataSource, {
            origin: 'Puebla',
            destination: 'Oaxaca',
            departureAt: minutesFromNow(240),
            tiers: [{ code: 'GENERAL', priceCents: 45000, capacity: 10 }],
        });
    });

    afterEach(async () => {
        await assertInventoryInvariant(dataSource);
    });

    afterAll(async () => {
        await dataSource.destroy();
        await app.close();
    });

    async function createPurchase(token: string): Promise<string> {
        const created = await postPurchase(app, purchaseBody(tripId, { payment: { token } }));
        return (created.body as { folio: string }).folio;
    }

    describe('found', () => {
        it('returns a confirmed purchase with its tickets and a masked buyer', async () => {
            const folio = await createPurchase('tok_success');

            const response = await postLookup(app, { folio, email: BUYER_EMAIL });

            const body = response.body as LookupBody;
            expect(response.status).toBe(200);
            expect(body).toMatchObject({ folio, status: 'CONFIRMED', channel: 'WEB' });
            expect(body.tickets).toHaveLength(1);
            expect(body.buyer).toEqual({ name: 'Ma*** L.', email: 'm***@example.com' });
            expect(JSON.stringify(response.body).toLowerCase()).not.toContain('maria@example.com');
        });

        it('matches a lower-case folio and an email with other case and surrounding whitespace', async () => {
            const folio = await createPurchase('tok_success');

            const response = await postLookup(app, {
                folio: ` ${folio.toLowerCase()} `,
                email: '  MARIA@example.COM ',
            });

            expect(response.status).toBe(200);
            expect((response.body as LookupBody).folio).toBe(folio);
        });

        it('returns a pending purchase with an unknown payment outcome and no tickets', async () => {
            const folio = await createPurchase('tok_timeout');

            const response = await postLookup(app, { folio, email: BUYER_EMAIL });

            expect(response.status).toBe(200);
            expect(response.body).toMatchObject({ folio, status: 'PENDING_PAYMENT' });
            expect(response.body).not.toHaveProperty('tickets');
        });

        it('returns a declined purchase as PAYMENT_FAILED', async () => {
            const folio = await createPurchase('tok_declined');

            const response = await postLookup(app, { folio, email: BUYER_EMAIL });

            expect(response.status).toBe(200);
            expect(response.body).toMatchObject({ folio, status: 'PAYMENT_FAILED' });
            expect(response.body).not.toHaveProperty('tickets');
        });

        it('returns an expired purchase as EXPIRED', async () => {
            const folio = await createPurchase('tok_timeout');
            await dataSource.query(`UPDATE purchases SET status = 'EXPIRED' WHERE folio = $1`, [folio]);
            await dataSource.query(`UPDATE ticket_tiers SET reserved_count = 0`);

            const response = await postLookup(app, { folio, email: BUYER_EMAIL });

            expect(response.status).toBe(200);
            expect(response.body).toMatchObject({ folio, status: 'EXPIRED' });
            expect(response.body).not.toHaveProperty('tickets');
        });
    });

    describe('not found', () => {
        it('answers the same 404 for an unknown folio and for a wrong email', async () => {
            const folio = await createPurchase('tok_success');

            const unknown = await postLookup(app, { folio: UNKNOWN_FOLIO, email: BUYER_EMAIL });
            const wrongEmail = await postLookup(app, { folio, email: 'someone.else@example.com' });

            expect(unknown.status).toBe(404);
            expect(wrongEmail.status).toBe(404);
            expect(unknown.headers['content-type']).toMatch(/^application\/problem\+json/);
            expect(unknown.body).toMatchObject({ code: 'PURCHASE_NOT_FOUND' });
            const { requestId: unknownRequestId, ...unknownProblem } = unknown.body as Record<string, unknown>;
            const { requestId: wrongRequestId, ...wrongProblem } = wrongEmail.body as Record<string, unknown>;
            expect(unknownRequestId).not.toBe(wrongRequestId);
            expect(JSON.stringify(wrongProblem)).toBe(JSON.stringify(unknownProblem));
            expect(JSON.stringify(wrongProblem)).not.toContain(folio);
        });

        it('never reaches a point-of-sale purchase without a buyer email', async () => {
            await dataSource.query(`INSERT INTO cashiers (name, api_key_hash) VALUES ('Cashier', repeat('a', 64))`);
            await dataSource.query(
                `INSERT INTO purchases (folio, trip_id, channel, cashier_id, status, total_cents, currency,
                                        idempotency_scope, idempotency_key, request_hash, expires_at)
                 SELECT 'SLK-7P0S-8P0S-9P0S', $1, 'POS', c.id, 'PENDING_PAYMENT', 0, 'MXN', 'pos:x',
                        'a1b2c3d4-0000-4000-8000-000000000000', repeat('b', 64), now() + interval '10 minutes'
                 FROM cashiers c`,
                [tripId],
            );

            const response = await postLookup(app, { folio: 'SLK-7P0S-8P0S-9P0S', email: 'null@example.com' });

            expect(response.status).toBe(404);
            expect(response.body).toMatchObject({ code: 'PURCHASE_NOT_FOUND' });
        });
    });

    describe('validation', () => {
        it.each([
            ['a folio of the wrong shape', { folio: 'SLK-123', email: BUYER_EMAIL }, 'folio'],
            ['a folio with forbidden letters', { folio: 'SLK-ILOU-ILOU-ILOU', email: BUYER_EMAIL }, 'folio'],
            ['an invalid email', { folio: UNKNOWN_FOLIO, email: 'not-an-email' }, 'email'],
            ['a missing email', { folio: UNKNOWN_FOLIO }, 'email'],
            ['an oversized email', { folio: UNKNOWN_FOLIO, email: `${'a'.repeat(250)}@example.com` }, 'email'],
        ])('rejects %s with 400 VALIDATION_ERROR', async (_name, body, field) => {
            const response = await postLookup(app, body);

            expect(response.status).toBe(400);
            expect(response.body).toMatchObject({ code: 'VALIDATION_ERROR' });
            const fields = (response.body as { errors: { field: string }[] }).errors.map((error) => error.field);
            expect(fields).toContain(field);
        });

        it('rejects an unknown field and never echoes the submitted values', async () => {
            const response = await postLookup(app, { folio: UNKNOWN_FOLIO, email: 'bad-address', extra: 'secret-x' });

            expect(response.status).toBe(400);
            const text = JSON.stringify(response.body);
            expect(text).not.toContain('bad-address');
            expect(text).not.toContain('secret-x');
        });
    });
});
