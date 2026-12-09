import { Logger, type ExecutionContext } from '@nestjs/common';
import { timingSafeEqual } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { afterEach, beforeEach, describe, expect, it, type MockInstance, vi } from 'vitest';
import { DomainError, ErrorCode } from '../common/domain-error.js';
import { getAuthenticatedCashier } from './authenticated-cashier.js';
import { hashPosKey } from './cashier-key.js';
import type { CashierCredential, CashiersRepository } from './cashiers.repository.js';
import { PosApiKeyGuard } from './pos-api-key.guard.js';

vi.mock('node:crypto', async (importOriginal) => {
    const actual = await importOriginal<typeof import('node:crypto')>();
    return { ...actual, timingSafeEqual: vi.fn(actual.timingSafeEqual) };
});

const VALID_KEY = 'valid-secret-pos-key';
const CASHIER_ID = '00000000-0000-4000-8000-000000000301';

function credential(overrides: Partial<CashierCredential> = {}): CashierCredential {
    return { id: CASHIER_ID, name: 'Ana', active: true, apiKeyHash: hashPosKey(VALID_KEY), ...overrides };
}

function fakeContext(header: string | string[] | undefined): { context: ExecutionContext; request: IncomingMessage } {
    const request = { headers: header === undefined ? {} : { 'x-pos-key': header } } as unknown as IncomingMessage;
    const response = { headersSent: true, setHeader: vi.fn() } as unknown as ServerResponse;
    const context = {
        switchToHttp: () => ({ getRequest: () => request, getResponse: () => response }),
    } as unknown as ExecutionContext;
    return { context, request };
}

describe('PosApiKeyGuard', () => {
    let findByKeyHash: ReturnType<typeof vi.fn<CashiersRepository['findByKeyHash']>>;
    let guard: PosApiKeyGuard;
    let warn: MockInstance<Logger['warn']>;

    beforeEach(() => {
        findByKeyHash = vi.fn<CashiersRepository['findByKeyHash']>().mockResolvedValue(credential());
        guard = new PosApiKeyGuard({ findByKeyHash } as unknown as CashiersRepository);
        warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
        vi.mocked(timingSafeEqual).mockClear();
    });

    afterEach(() => {
        vi.restoreAllMocks();
    });

    async function rejection(header: string | string[] | undefined): Promise<DomainError> {
        const error: unknown = await guard.canActivate(fakeContext(header).context).then(
            () => undefined,
            (reason: unknown) => reason,
        );
        expect(error).toBeInstanceOf(DomainError);
        return error as DomainError;
    }

    it('attaches the cashier (without key or hash) and allows a valid key', async () => {
        const { context, request } = fakeContext(VALID_KEY);
        await expect(guard.canActivate(context)).resolves.toBe(true);
        expect(getAuthenticatedCashier(request)).toEqual({ id: CASHIER_ID, name: 'Ana' });
        expect(findByKeyHash).toHaveBeenCalledWith(hashPosKey(VALID_KEY));
        expect(timingSafeEqual).toHaveBeenCalledTimes(1);
        expect(warn).not.toHaveBeenCalled();
    });

    it.each([
        ['missing', undefined],
        ['empty', ''],
        ['repeated (array)', ['a', 'b']],
    ])('rejects a %s header with POS_KEY_REQUIRED', async (_label, header) => {
        const error = await rejection(header);
        expect(error.code).toBe(ErrorCode.PosKeyRequired);
        expect(error.status).toBe(401);
        expect(findByKeyHash).not.toHaveBeenCalled();
        expect(warn).toHaveBeenCalledWith(expect.objectContaining({ event: 'pos.auth_failed', reason: 'missing_key' }));
    });

    it('rejects an oversized key before hashing or querying', async () => {
        const error = await rejection('k'.repeat(257));
        expect(error.code).toBe(ErrorCode.PosKeyInvalid);
        expect(findByKeyHash).not.toHaveBeenCalled();
        expect(warn).toHaveBeenCalledWith(expect.objectContaining({ reason: 'invalid_key' }));
    });

    it('rejects an unknown key with POS_KEY_INVALID', async () => {
        findByKeyHash.mockResolvedValue(null);
        const error = await rejection('unknown-key');
        expect(error.code).toBe(ErrorCode.PosKeyInvalid);
        expect(error.status).toBe(401);
        expect(warn).toHaveBeenCalledWith(expect.objectContaining({ reason: 'invalid_key' }));
        expect(warn.mock.calls[0][0]).not.toHaveProperty('cashierId');
    });

    it('rejects when the stored hash does not match the presented one (defence in depth)', async () => {
        findByKeyHash.mockResolvedValue(credential({ apiKeyHash: hashPosKey('another-key') }));
        const error = await rejection(VALID_KEY);
        expect(error.code).toBe(ErrorCode.PosKeyInvalid);
        expect(timingSafeEqual).toHaveBeenCalledTimes(1);
    });

    it('rejects an inactive cashier with CASHIER_INACTIVE and logs only its id', async () => {
        findByKeyHash.mockResolvedValue(credential({ active: false }));
        const error = await rejection(VALID_KEY);
        expect(error.code).toBe(ErrorCode.CashierInactive);
        expect(error.status).toBe(403);
        expect(warn).toHaveBeenCalledWith(
            expect.objectContaining({ reason: 'inactive_cashier', cashierId: CASHIER_ID }),
        );
    });

    it('never leaks the key or its hash in errors or logs', async () => {
        const failures: (string | undefined)[] = [VALID_KEY, undefined, 'k'.repeat(300)];
        findByKeyHash.mockResolvedValue(credential({ active: false }));
        for (const header of failures) {
            const error = await rejection(header);
            const surfaced = JSON.stringify([error.message, error.extensions, error.headers, warn.mock.calls]);
            expect(surfaced).not.toContain(VALID_KEY);
            expect(surfaced).not.toContain(hashPosKey(VALID_KEY));
        }
    });
});
