import type { NestNodeApplication } from '@nestjs/platform-node';
import request from 'supertest';
import type { DataSource } from 'typeorm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { SeedTripId } from '../../src/database/seeds/development-data.js';
import { seedDevelopmentData } from '../../src/database/seeds/development.seed.js';
import { createTestApp } from '../helpers/create-test-app.js';
import { createTestDataSource, truncateAllTables } from '../helpers/database.js';
import { insertTripWithTiers, minutesFromNow } from '../helpers/fixtures.js';

const UNKNOWN_TRIP_ID = '3f0c1a52-7d4e-4b6a-9c1d-2e5f8a9b0c7d';
const NOT_V4_UUID = 'a0eebc99-9c0b-11d1-8b2e-6c0d1e2f3a4b';

interface TierBody {
    code: string;
    name: string;
    priceCents: number;
    currency: string;
    capacity: number;
    available: number;
}

interface TripDetailBody {
    id: string;
    salesOpen: boolean;
    tiers: TierBody[];
}

describe('GET /api/trips/:id and /api/trips/:id/availability', () => {
    let app: NestNodeApplication;
    let dataSource: DataSource;

    beforeAll(async () => {
        app = await createTestApp();
        dataSource = await createTestDataSource();
    });

    beforeEach(async () => {
        await truncateAllTables(dataSource);
    });

    afterAll(async () => {
        await dataSource.destroy();
        await app.close();
    });

    it('returns the trip with salesOpen and its tiers, cheapest first', async () => {
        const departureAt = minutesFromNow(120);
        const tripId = await insertTripWithTiers(dataSource, {
            origin: 'Puebla',
            destination: 'Oaxaca',
            departureAt,
            tiers: [
                { code: 'PREFERRED', name: 'Preferred', priceCents: 70000, capacity: 4, soldCount: 1 },
                { code: 'GENERAL', name: 'General', priceCents: 45000, capacity: 10, reservedCount: 2, soldCount: 3 },
            ],
        });

        const response = await request(app.getHttpServer()).get(`/api/trips/${tripId}`);

        expect(response.status).toBe(200);
        expect(response.body).toEqual({
            id: tripId,
            origin: 'Puebla',
            destination: 'Oaxaca',
            departureAt: departureAt.toISOString(),
            status: 'SCHEDULED',
            salesOpen: true,
            tiers: [
                { code: 'GENERAL', name: 'General', priceCents: 45000, currency: 'MXN', capacity: 10, available: 5 },
                { code: 'PREFERRED', name: 'Preferred', priceCents: 70000, currency: 'MXN', capacity: 4, available: 3 },
            ],
        });
    });

    it('returns the availability per tier', async () => {
        const tripId = await insertTripWithTiers(dataSource, {
            origin: 'Puebla',
            destination: 'Oaxaca',
            departureAt: minutesFromNow(120),
            tiers: [
                { code: 'GENERAL', priceCents: 45000, capacity: 10, reservedCount: 2, soldCount: 8 },
                { code: 'PREFERRED', priceCents: 70000, capacity: 4 },
            ],
        });

        const response = await request(app.getHttpServer()).get(`/api/trips/${tripId}/availability`);

        expect(response.status).toBe(200);
        expect(response.body).toEqual({
            tripId,
            salesOpen: true,
            tiers: [
                { code: 'GENERAL', available: 0 },
                { code: 'PREFERRED', available: 4 },
            ],
        });
    });

    it.each([
        ['inside the sales cutoff', { departureAt: minutesFromNow(20) }],
        ['already departed', { departureAt: minutesFromNow(-60) }],
        ['cancelled', { departureAt: minutesFromNow(24 * 60), status: 'CANCELLED' as const }],
    ])('reports salesOpen false for a trip %s', async (_label, trip) => {
        const tripId = await insertTripWithTiers(dataSource, { origin: 'Puebla', destination: 'Oaxaca', ...trip });

        const detail = await request(app.getHttpServer()).get(`/api/trips/${tripId}`);
        const availability = await request(app.getHttpServer()).get(`/api/trips/${tripId}/availability`);

        expect((detail.body as TripDetailBody).salesOpen).toBe(false);
        expect((availability.body as TripDetailBody).salesOpen).toBe(false);
    });

    it('serves the seeded trips by their fixed ids', async () => {
        await seedDevelopmentData(dataSource, { posApiKey: 'test-pos-key-0123456789' });

        const response = await request(app.getHttpServer()).get(
            `/api/trips/${SeedTripId.MexicoCityGuadalajaraMorning}`,
        );

        expect(response.status).toBe(200);
        expect((response.body as TripDetailBody).tiers.map((tier) => tier.code)).toEqual(['GENERAL', 'PREFERRED']);
    });

    describe.each([[''], ['/availability']])('GET /api/trips/:id%s', (suffix) => {
        it.each([['not-a-uuid'], [NOT_V4_UUID]])('rejects the id %s with 400 VALIDATION_ERROR', async (id) => {
            const response = await request(app.getHttpServer()).get(`/api/trips/${id}${suffix}`);

            expect(response.status).toBe(400);
            expect(response.body).toMatchObject({ code: 'VALIDATION_ERROR' });
        });

        it('answers an unknown trip with 404 TRIP_NOT_FOUND', async () => {
            const response = await request(app.getHttpServer()).get(`/api/trips/${UNKNOWN_TRIP_ID}${suffix}`);

            expect(response.status).toBe(404);
            expect(response.headers['content-type']).toMatch(/^application\/problem\+json/);
            expect(response.body).toMatchObject({ status: 404, code: 'TRIP_NOT_FOUND' });
        });
    });
});
