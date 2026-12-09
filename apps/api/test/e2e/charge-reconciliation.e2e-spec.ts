import { randomUUID } from 'node:crypto';
import { Logger } from '@nestjs/common';
import type { NestNodeApplication } from '@nestjs/platform-node';
import type { DataSource } from 'typeorm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { MockPaymentGateway } from '../../src/payments/mock-payment.gateway.js';
import { PAYMENT_GATEWAY } from '../../src/payments/payment-gateway.port.js';
import { PurchasesRepository } from '../../src/purchases/purchases.repository.js';
import { assertInventoryInvariant } from '../helpers/assert-inventory-invariant.js';
import { createTestApp } from '../helpers/create-test-app.js';
import { createTestDataSource, truncateAllTables } from '../helpers/database.js';
import { insertCashier, insertTripWithTiers, minutesFromNow } from '../helpers/fixtures.js';
import {
    countRows,
    postLookup,
    postPosPurchase,
    postPurchase,
    purchaseBody,
    tierCounters,
} from '../helpers/purchases.js';

const BUYER_EMAIL = 'osmar@gmail.com';
const POS_KEY = 'ana-pos-key-0123456789';

interface StoredPurchase {
    folio: string;
    status: string;
    payment_result: string | null;
    payment_reference: string | null;
    refund_required: boolean;
}

interface ResponseBody {
    folio: string;
    status: string;
    code: string;
    tickets?: unknown[];
}

const bodyOf = (response: { body: unknown }) => response.body as ResponseBody;

describe('charge reconciliation', () => {
    let app: NestNodeApplication;
    let dataSource: DataSource;
    let gateway: MockPaymentGateway;
    let repository: PurchasesRepository;
    let tripId: string;
    let chargesBefore = 0;

    beforeAll(async () => {
        app = await createTestApp();
        dataSource = await createTestDataSource();
        gateway = app.get<MockPaymentGateway>(PAYMENT_GATEWAY);
        repository = app.get(PurchasesRepository);
    });

    beforeEach(async () => {
        await truncateAllTables(dataSource);
        chargesBefore = gateway.chargeCount;
        tripId = await insertTripWithTiers(dataSource, {
            origin: 'Puebla',
            destination: 'Oaxaca',
            departureAt: minutesFromNow(240),
            tiers: [
                { code: 'GENERAL', priceCents: 45000, capacity: 20 },
                { code: 'PREFERRED', priceCents: 70000, capacity: 20 },
            ],
        });
        vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
        vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    });

    afterEach(async () => {
        vi.restoreAllMocks();
        await assertInventoryInvariant(dataSource);
    });

    afterAll(async () => {
        await dataSource.destroy();
        await app.close();
    });

    const chargesMade = () => gateway.chargeCount - chargesBefore;

    async function storedPurchases(): Promise<StoredPurchase[]> {
        return dataSource.query(
            `SELECT folio, status, payment_result, payment_reference, refund_required FROM purchases`,
        );
    }

    function failTicketIssuingOnce(): void {
        vi.spyOn(repository, 'insertTicket').mockRejectedValueOnce(
            Object.assign(new Error('deadlock detected: SELECT secret'), { name: 'QueryFailedError' }),
        );
    }

    describe('a failure after the charge succeeded', () => {
        it('answers 202 and keeps the charge, the seats and no tickets', async () => {
            failTicketIssuingOnce();

            const response = await postPurchase(app, purchaseBody(tripId));

            expect(response.status).toBe(202);
            expect(response.body).toMatchObject({ status: 'PENDING_PAYMENT', channel: 'WEB' });
            expect(bodyOf(response).tickets).toBeUndefined();
            expect(chargesMade()).toBe(1);
            const [stored] = await storedPurchases();
            expect(stored).toMatchObject({ status: 'PENDING_PAYMENT', payment_result: 'SUCCEEDED' });
            expect(stored.payment_reference).toEqual(expect.any(String));
            expect(stored.refund_required).toBe(false);
            expect(await tierCounters(dataSource, tripId)).toEqual([
                { code: 'GENERAL', reserved: 1, sold: 0 },
                { code: 'PREFERRED', reserved: 0, sold: 0 },
            ]);
            expect(await countRows(dataSource, 'tickets')).toBe(0);
        });

        it('logs the deferral without PII, token, stack or SQL', async () => {
            failTicketIssuingOnce();

            const response = await postPurchase(app, purchaseBody(tripId));

            const entries = vi
                .mocked(Logger.prototype.warn)
                .mock.calls.map((call) => call[0] as Record<string, unknown>);
            const deferred = entries.find((entry) => entry.event === 'purchase.confirmation_deferred');
            expect(deferred).toMatchObject({
                event: 'purchase.confirmation_deferred',
                folio: bodyOf(response).folio,
                channel: 'WEB',
                errorType: 'QueryFailedError',
            });
            expect(deferred).toHaveProperty('requestId');
            expect(deferred).toHaveProperty('purchaseId');
            const serialized = JSON.stringify(deferred);
            for (const secret of [BUYER_EMAIL, 'Osmar', 'tok_success', 'SELECT', 'deadlock']) {
                expect(serialized).not.toContain(secret);
            }
        });

        it('answers a replay with 202 and never charges again', async () => {
            failTicketIssuingOnce();
            const key = randomUUID();
            const first = await postPurchase(app, purchaseBody(tripId), key);
            expect(first.status).toBe(202);

            const replay = await postPurchase(app, purchaseBody(tripId), key);

            expect(replay.status).toBe(202);
            expect(replay.headers['idempotent-replayed']).toBe('true');
            expect(bodyOf(replay).folio).toBe(bodyOf(first).folio);
            expect(chargesMade()).toBe(1);
        });

        it('answers 500 without internals and logs the unrecorded charge when recording it fails too', async () => {
            failTicketIssuingOnce();
            vi.spyOn(repository, 'recordSucceededCharge').mockRejectedValueOnce(new Error('connection lost'));

            const response = await postPurchase(app, purchaseBody(tripId));

            expect(response.status).toBe(500);
            expect(bodyOf(response).code).toBe('INTERNAL_ERROR');
            expect(JSON.stringify(response.body)).not.toMatch(/deadlock|SELECT|connection lost/);
            const [stored] = await storedPurchases();
            expect(stored).toMatchObject({ status: 'PENDING_PAYMENT', payment_result: null });
            const errors = vi
                .mocked(Logger.prototype.error)
                .mock.calls.map((call) => call[0] as Record<string, unknown>);
            const unrecorded = errors.find((entry) => entry.event === 'purchase.charge_unrecorded');
            expect(unrecorded).toMatchObject({ folio: stored.folio });
            expect(unrecorded).toHaveProperty('purchaseId');
            expect(JSON.stringify(unrecorded)).not.toMatch(/SELECT|deadlock|tok_success/);
        });

        it('treats the normal "expired before confirmation" path as before: 409 and refund required', async () => {
            vi.spyOn(repository, 'markConfirmed').mockResolvedValueOnce(false);

            const response = await postPurchase(app, purchaseBody(tripId));

            expect(response.status).toBe(409);
            expect(bodyOf(response).code).toBe('PURCHASE_EXPIRED');
            const [stored] = await storedPurchases();
            expect(stored.refund_required).toBe(true);
        });

        it('defers a point-of-sale sale too, with Location on the 202', async () => {
            const cashierId = await insertCashier(dataSource, { name: 'Ana', apiKey: POS_KEY });
            failTicketIssuingOnce();

            const response = await postPosPurchase(app, POS_KEY, purchaseBody(tripId, { buyer: undefined }));

            expect(response.status).toBe(202);
            expect(response.body).toMatchObject({ status: 'PENDING_PAYMENT', channel: 'POS' });
            expect(response.headers.location).toBe(`/api/pos/purchases/${bodyOf(response).folio}`);
            const entries = vi
                .mocked(Logger.prototype.warn)
                .mock.calls.map((call) => call[0] as Record<string, unknown>);
            expect(entries.find((entry) => entry.event === 'purchase.confirmation_deferred')).toMatchObject({
                channel: 'POS',
                cashierId,
            });
            expect((await storedPurchases())[0]).toMatchObject({ payment_result: 'SUCCEEDED' });
        });

        it('shows the deferred purchase as pending in the web lookup', async () => {
            failTicketIssuingOnce();
            const response = await postPurchase(app, purchaseBody(tripId));

            const lookup = await postLookup(app, { folio: bodyOf(response).folio, email: BUYER_EMAIL });

            expect(lookup.status).toBe(200);
            expect(bodyOf(lookup).status).toBe('PENDING_PAYMENT');
        });
    });
});
