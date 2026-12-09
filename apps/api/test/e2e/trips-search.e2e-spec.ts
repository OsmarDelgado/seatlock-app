import type { NestNodeApplication } from '@nestjs/platform-node';
import request from 'supertest';
import type { DataSource } from 'typeorm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { MAX_PAGE } from '../../src/trips/trips.constants.js';
import { createTestApp } from '../helpers/create-test-app.js';
import { createTestDataSource, truncateAllTables } from '../helpers/database.js';
import { insertTripWithTiers, minutesFromNow } from '../helpers/fixtures.js';

interface TripSummaryBody {
    id: string;
    origin: string;
    destination: string;
    departureAt: string;
    status: string;
    minPriceCents: number;
    currency: string;
    availableTotal: number;
}

interface SearchBody {
    items: TripSummaryBody[];
    page: number;
    limit: number;
    total: number;
}

// America/Mexico_City has been UTC-6 all year since 2022, so local midnight is 06:00 UTC.
const SEARCH_DATE = '2031-03-10';

describe('GET /api/trips', () => {
    let app: NestNodeApplication;
    let dataSource: DataSource;

    async function search(query: Record<string, string>): Promise<{ status: number; body: SearchBody }> {
        const response = await request(app.getHttpServer()).get('/api/trips').query(query);
        return { status: response.status, body: response.body as SearchBody };
    }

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

    it('without a date returns only future trips, soonest first, with price and availability', async () => {
        await insertTripWithTiers(dataSource, {
            origin: 'Puebla',
            destination: 'Oaxaca',
            departureAt: minutesFromNow(-5),
        });
        const later = await insertTripWithTiers(dataSource, {
            origin: 'Puebla',
            destination: 'Oaxaca',
            departureAt: minutesFromNow(600),
            tiers: [
                { code: 'GENERAL', priceCents: 45000, capacity: 10, reservedCount: 2, soldCount: 3 },
                { code: 'PREFERRED', priceCents: 70000, capacity: 4, soldCount: 4 },
            ],
        });
        const sooner = await insertTripWithTiers(dataSource, {
            origin: 'Puebla',
            destination: 'Oaxaca',
            departureAt: minutesFromNow(60),
            status: 'CANCELLED',
        });

        const { status, body } = await search({});

        expect(status).toBe(200);
        expect(body).toMatchObject({ page: 1, limit: 20, total: 2 });
        expect(body.items.map((item) => item.id)).toEqual([sooner, later]);
        expect(body.items[0].status).toBe('CANCELLED');
        expect(body.items[1]).toEqual({
            id: later,
            origin: 'Puebla',
            destination: 'Oaxaca',
            departureAt: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/) as string,
            status: 'SCHEDULED',
            minPriceCents: 45000,
            currency: 'MXN',
            availableTotal: 5,
        });
    });

    it('matches origin and destination exactly, ignoring case', async () => {
        const match = await insertTripWithTiers(dataSource, {
            origin: 'Guadalajara',
            destination: 'Monterrey',
            departureAt: minutesFromNow(120),
        });
        await insertTripWithTiers(dataSource, {
            origin: 'Guadalajara',
            destination: 'Monterrey Norte',
            departureAt: minutesFromNow(120),
        });
        await insertTripWithTiers(dataSource, {
            origin: 'Monterrey',
            destination: 'Guadalajara',
            departureAt: minutesFromNow(120),
        });

        const { body } = await search({ origin: 'GUADALAJARA', destination: 'monterrey' });

        expect(body.items.map((item) => item.id)).toEqual([match]);
        expect(body.total).toBe(1);
        expect((await search({ origin: 'Guadal' })).body.total).toBe(0);
    });

    it('with a date returns the trips of that local Mexico City day, boundaries included', async () => {
        const atLocalMidnight = await insertTripWithTiers(dataSource, {
            origin: 'León',
            destination: 'Morelia',
            departureAt: new Date('2031-03-10T06:00:00Z'),
        });
        const lateEvening = await insertTripWithTiers(dataSource, {
            origin: 'León',
            destination: 'Morelia',
            departureAt: new Date('2031-03-11T05:30:00Z'),
        });
        await insertTripWithTiers(dataSource, {
            origin: 'León',
            destination: 'Morelia',
            departureAt: new Date('2031-03-10T05:59:59Z'),
        });
        await insertTripWithTiers(dataSource, {
            origin: 'León',
            destination: 'Morelia',
            departureAt: new Date('2031-03-11T06:30:00Z'),
        });

        const { status, body } = await search({ date: SEARCH_DATE });

        expect(status).toBe(200);
        expect(body.items.map((item) => item.id)).toEqual([atLocalMidnight, lateEvening]);
        expect(body.total).toBe(2);
    });

    it('paginates with page and limit and reports the full total', async () => {
        const ids: string[] = [];
        for (let hour = 1; hour <= 5; hour += 1) {
            ids.push(
                await insertTripWithTiers(dataSource, {
                    origin: 'Toluca',
                    destination: 'Cuernavaca',
                    departureAt: minutesFromNow(hour * 60),
                }),
            );
        }

        const { body } = await search({ page: '2', limit: '2' });

        expect(body).toMatchObject({ page: 2, limit: 2, total: 5 });
        expect(body.items.map((item) => item.id)).toEqual(ids.slice(2, 4));
        expect((await search({ page: '4', limit: '2' })).body).toMatchObject({ items: [], total: 5 });
    });

    it.each([
        ['an impossible calendar date', { date: '2031-02-30' }],
        ['a date in another format', { date: '10/03/2031' }],
        ['a date with a time', { date: '2031-03-10T00:00' }],
        ['page 0', { page: '0' }],
        ['a fractional page', { page: '1.5' }],
        ['a page beyond the maximum', { page: String(MAX_PAGE + 1) }],
        ['limit above 50', { limit: '51' }],
        ['limit 0', { limit: '0' }],
        ['a non-numeric limit', { limit: 'ten' }],
        ['an origin over 80 characters', { origin: 'x'.repeat(81) }],
        ['an unknown parameter', { sort: 'price' }],
    ])('rejects %s with 400 VALIDATION_ERROR', async (_label, query) => {
        const response = await request(app.getHttpServer()).get('/api/trips').query(query);

        expect(response.status).toBe(400);
        expect(response.body).toMatchObject({ code: 'VALIDATION_ERROR' });
    });

    it('accepts the maximum page', async () => {
        expect((await search({ page: String(MAX_PAGE) })).status).toBe(200);
    });

    it('accepts the maximum limit of 50', async () => {
        expect((await search({ limit: '50' })).status).toBe(200);
    });
});
