import type { NestNodeApplication } from '@nestjs/platform-node';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestApp } from '../helpers/create-test-app.js';

describe('GET /api/health', () => {
    let app: NestNodeApplication;

    beforeAll(async () => {
        app = await createTestApp();
    });

    afterAll(async () => {
        await app.close();
    });

    it('returns 200 with status ok and db up when the database answers', async () => {
        const response = await request(app.getHttpServer()).get('/api/health');

        expect(response.status).toBe(200);
        expect(response.body).toEqual({ status: 'ok', db: 'up' });
    });

    it('sends the security headers set by helmet', async () => {
        const response = await request(app.getHttpServer()).get('/api/health');

        expect(response.headers['x-content-type-options']).toBe('nosniff');
        expect(response.headers['content-security-policy']).toBeDefined();
    });

    it('rejects JSON bodies larger than 16 kb with 413', async () => {
        const body = JSON.stringify({ padding: 'x'.repeat(17 * 1024) });

        const response = await request(app.getHttpServer())
            .post('/api/health')
            .set('Content-Type', 'application/json')
            .send(body);

        expect(response.status).toBe(413);
        expect(response.body).toMatchObject({ code: 'PAYLOAD_TOO_LARGE' });
    });

    it('serves the OpenAPI document outside production', async () => {
        const response = await request(app.getHttpServer()).get('/api/docs-json');

        expect(response.status).toBe(200);
        expect(response.body).toHaveProperty(['paths', '/api/health']);
    });

    describe('when the database is unreachable', () => {
        beforeAll(async () => {
            await app.get(DataSource).destroy();
        });

        it('returns a 503 SERVICE_UNAVAILABLE problem with db down', async () => {
            const response = await request(app.getHttpServer()).get('/api/health');

            expect(response.status).toBe(503);
            expect(response.headers['content-type']).toMatch(/^application\/problem\+json/);
            expect(response.body).toMatchObject({ status: 503, code: 'SERVICE_UNAVAILABLE', db: 'down' });
        });
    });
});
