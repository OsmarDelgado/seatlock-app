import { Controller, Get, Logger, UseGuards } from '@nestjs/common';
import type { NestNodeApplication } from '@nestjs/platform-node';
import request from 'supertest';
import type { DataSource } from 'typeorm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, type MockInstance, vi } from 'vitest';
import { AuthModule } from '../../src/auth/auth.module.js';
import { CurrentCashier } from '../../src/auth/current-cashier.decorator.js';
import { PosApiKeyGuard } from '../../src/auth/pos-api-key.guard.js';
import { hashPosKey } from '../../src/auth/cashier-key.js';
import type { AuthenticatedCashier } from '../../src/auth/authenticated-cashier.js';
import { createTestApp } from '../helpers/create-test-app.js';
import { createTestDataSource, truncateAllTables } from '../helpers/database.js';
import { insertCashier } from '../helpers/fixtures.js';

const ANA_KEY = 'ana-pos-key-0123456789';
const BEA_KEY = 'bea-pos-key-9876543210';
const INACTIVE_KEY = 'inactive-pos-key-0000';

/** Throwaway route: the real POS endpoints arrive later; this one only exercises the guard and the decorator. */
@Controller('test-pos')
@UseGuards(PosApiKeyGuard)
class GuardedController {
    @Get('whoami')
    whoami(@CurrentCashier() cashier: AuthenticatedCashier): { cashierId: string; name: string } {
        return { cashierId: cashier.id, name: cashier.name };
    }
}

@Controller('test-unguarded')
class UnguardedController {
    @Get('whoami')
    whoami(@CurrentCashier() cashier: AuthenticatedCashier): AuthenticatedCashier {
        return cashier;
    }
}

interface ProblemBody {
    code: string;
    status: number;
    requestId: string;
    detail?: string;
}

describe('POS authentication', () => {
    let app: NestNodeApplication;
    let dataSource: DataSource;
    let anaId: string;
    let beaId: string;
    let inactiveId: string;
    let warn: MockInstance<Logger['warn']>;

    beforeAll(async () => {
        app = await createTestApp([GuardedController, UnguardedController], (builder) => builder, [AuthModule]);
        dataSource = await createTestDataSource();
    });

    beforeEach(async () => {
        await truncateAllTables(dataSource);
        anaId = await insertCashier(dataSource, { name: 'Ana', apiKey: ANA_KEY });
        beaId = await insertCashier(dataSource, { name: 'Bea', apiKey: BEA_KEY });
        inactiveId = await insertCashier(dataSource, { name: 'Gone', apiKey: INACTIVE_KEY, active: false });
        warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    });

    afterEach(() => {
        vi.restoreAllMocks();
    });

    afterAll(async () => {
        await dataSource.destroy();
        await app.close();
    });

    function whoami(key?: string): request.Test {
        const test = request(app.getHttpServer()).get('/api/test-pos/whoami');
        if (key !== undefined) {
            void test.set('X-POS-Key', key);
        }
        return test;
    }

    it('answers 401 POS_KEY_REQUIRED without the header', async () => {
        const response = await whoami();
        const body = response.body as ProblemBody;
        expect(response.status).toBe(401);
        expect(response.headers['content-type']).toContain('application/problem+json');
        expect(body.code).toBe('POS_KEY_REQUIRED');
        expect(body.requestId).toBe(response.headers['x-request-id']);
    });

    it('answers 401 POS_KEY_REQUIRED for an empty key', async () => {
        const response = await whoami('');
        expect(response.status).toBe(401);
        expect((response.body as ProblemBody).code).toBe('POS_KEY_REQUIRED');
    });

    it('answers 401 POS_KEY_INVALID for a wrong key', async () => {
        const response = await whoami('definitely-not-a-key');
        expect(response.status).toBe(401);
        expect((response.body as ProblemBody).code).toBe('POS_KEY_INVALID');
    });

    it('answers 401 POS_KEY_INVALID for an oversized key', async () => {
        const response = await whoami('k'.repeat(5000));
        expect(response.status).toBe(401);
        expect((response.body as ProblemBody).code).toBe('POS_KEY_INVALID');
    });

    it('answers 403 CASHIER_INACTIVE for a deactivated cashier', async () => {
        const response = await whoami(INACTIVE_KEY);
        const body = response.body as ProblemBody;
        expect(response.status).toBe(403);
        expect(body.code).toBe('CASHIER_INACTIVE');
        expect(body.requestId).toBeTruthy();
    });

    it('answers 200 with the cashier for a valid key', async () => {
        const response = await whoami(ANA_KEY);
        expect(response.status).toBe(200);
        expect(response.body).toEqual({ cashierId: anaId, name: 'Ana' });
    });

    it('does not match a key in a different case or with inner whitespace (HTTP trims the edges itself)', async () => {
        for (const key of [ANA_KEY.toUpperCase(), ANA_KEY.replace('-', ' -')]) {
            const response = await whoami(key);
            expect(response.status).toBe(401);
        }
    });

    it('resolves each cashier to its own identity', async () => {
        const ana = await whoami(ANA_KEY);
        const bea = await whoami(BEA_KEY);
        expect(ana.body).toEqual({ cashierId: anaId, name: 'Ana' });
        expect(bea.body).toEqual({ cashierId: beaId, name: 'Bea' });
        expect(inactiveId).not.toBe(anaId);
    });

    it('never echoes or logs the key or its hash', async () => {
        const responses = [
            await whoami(),
            await whoami('wrong-secret-key'),
            await whoami(INACTIVE_KEY),
            await whoami(ANA_KEY),
        ];
        const surfaced = JSON.stringify([
            responses.map((response) => [response.status, response.headers, response.body as unknown]),
            warn.mock.calls,
        ]);
        for (const secret of [
            'wrong-secret-key',
            INACTIVE_KEY,
            ANA_KEY,
            hashPosKey(ANA_KEY),
            hashPosKey(INACTIVE_KEY),
        ]) {
            expect(surfaced).not.toContain(secret);
        }
        expect(warn).toHaveBeenCalledWith(expect.objectContaining({ event: 'pos.auth_failed', reason: 'invalid_key' }));
        expect(warn).toHaveBeenCalledWith(
            expect.objectContaining({ event: 'pos.auth_failed', reason: 'inactive_cashier', cashierId: inactiveId }),
        );
    });

    it('does not touch purchases', async () => {
        await whoami(ANA_KEY);
        await whoami('nope');
        const rows: { count: string }[] = await dataSource.query('SELECT count(*) FROM purchases');
        expect(rows[0].count).toBe('0');
    });

    it('fails with 500 INTERNAL_ERROR when CurrentCashier is used without the guard', async () => {
        vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
        const response = await request(app.getHttpServer()).get('/api/test-unguarded/whoami');
        expect(response.status).toBe(500);
        expect((response.body as ProblemBody).code).toBe('INTERNAL_ERROR');
    });
});
