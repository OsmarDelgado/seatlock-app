import type { NestNodeApplication } from '@nestjs/platform-node';
import { getOptionsToken } from '@nestjs/throttler';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CREATE_PURCHASE_THROTTLE, LOOKUP_PURCHASE_THROTTLE } from '../../src/purchases/purchases.constants.js';
import { createTestApp } from '../helpers/create-test-app.js';
import { postLookup, postPosPurchase, postPurchase } from '../helpers/purchases.js';

const PROBLEM_JSON = /^application\/problem\+json/;
const LOOKUP_BODY = { folio: 'SLK-AAAA-BBBB-CCCC', email: 'maria@example.com' };

/**
 * The E2E environment turns throttling off (`THROTTLE_ENABLED=false`) so the other suites are never limited.
 * This suite replaces the throttler options of its own app instance with the production limits and no `skipIf`.
 * The counters live in that instance's in-memory storage, so nothing leaks into other suites.
 */
describe('request throttling', () => {
    let app: NestNodeApplication;

    beforeAll(async () => {
        app = await createTestApp([], (builder) =>
            builder.overrideProvider(getOptionsToken()).useValue({ throttlers: [{ ttl: 60_000, limit: 100 }] }),
        );
    });

    afterAll(async () => {
        await app.close();
    });

    it('answers 429 RATE_LIMITED to the 11th lookup in a minute and none of the first 10', async () => {
        for (let attempt = 1; attempt <= LOOKUP_PURCHASE_THROTTLE.limit; attempt += 1) {
            const allowed = await postLookup(app, LOOKUP_BODY);
            expect(allowed.status, `lookup ${attempt}`).toBe(404);
        }

        const limited = await postLookup(app, LOOKUP_BODY);

        expect(limited.status).toBe(429);
        expect(limited.headers['content-type']).toMatch(PROBLEM_JSON);
        expect(limited.body).toMatchObject({ status: 429, code: 'RATE_LIMITED' });
        expect((limited.body as { requestId?: string }).requestId).toEqual(expect.any(String));
        expect(limited.headers['retry-after']).toBeDefined();
    });

    it('does not apply the lookup limit to other routes', async () => {
        const health = await request(app.getHttpServer()).get('/api/health');

        expect(health.status).toBe(200);
    });

    it('answers 429 RATE_LIMITED to the 21st purchase request in a minute and none of the first 20', async () => {
        // A request without an Idempotency-Key is rejected with 400 before it touches inventory, but the guard counts it.
        for (let attempt = 1; attempt <= CREATE_PURCHASE_THROTTLE.limit; attempt += 1) {
            const allowed = await postPurchase(app, {}, null);
            expect(allowed.status, `purchase ${attempt}`).toBe(400);
        }

        const limited = await postPurchase(app, {}, null);

        expect(limited.status).toBe(429);
        expect(limited.headers['content-type']).toMatch(PROBLEM_JSON);
        expect(limited.body).toMatchObject({ status: 429, code: 'RATE_LIMITED' });
        expect((limited.body as { requestId?: string }).requestId).toEqual(expect.any(String));
    });

    it('answers 429 RATE_LIMITED to the 21st POS purchase request in a minute, before authenticating', async () => {
        // Without a key the guard answers 401, but the throttler counts the attempt first.
        for (let attempt = 1; attempt <= CREATE_PURCHASE_THROTTLE.limit; attempt += 1) {
            const allowed = await postPosPurchase(app, null, {}, null);
            expect(allowed.status, `POS purchase ${attempt}`).toBe(401);
        }

        const limited = await postPosPurchase(app, null, {}, null);

        expect(limited.status).toBe(429);
        expect(limited.body).toMatchObject({ status: 429, code: 'RATE_LIMITED' });
    });
});
