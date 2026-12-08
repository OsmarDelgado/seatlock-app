import { isUUID } from 'class-validator';
import { describe, expect, it } from 'vitest';
import { SEED_CASHIER_ID, SEED_TRIPS } from './development-data.js';

describe('development seed data', () => {
    it('uses UUID v4 ids, so seeded trips pass the @IsUUID("4") route validation', () => {
        const ids = [SEED_CASHIER_ID, ...SEED_TRIPS.flatMap((trip) => [trip.id, ...trip.tiers.map((tier) => tier.id)])];

        expect(ids.filter((id) => !isUUID(id, '4'))).toEqual([]);
    });
});
