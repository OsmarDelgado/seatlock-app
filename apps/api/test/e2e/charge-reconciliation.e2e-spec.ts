import { randomUUID } from 'node:crypto';
import { Logger } from '@nestjs/common';
import type { NestNodeApplication } from '@nestjs/platform-node';
import { DataSource } from 'typeorm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { MockPaymentGateway } from '../../src/payments/mock-payment.gateway.js';
import { PAYMENT_GATEWAY } from '../../src/payments/payment-gateway.port.js';
import { ChargeFinalizationService } from '../../src/purchases/charge-finalization.service.js';
import { PurchaseConfirmationService } from '../../src/purchases/purchase-confirmation.service.js';
import { ReservationExpiryService } from '../../src/purchases/reservation-expiry.service.js';
import { PurchasesRepository } from '../../src/purchases/purchases.repository.js';
import { assertInventoryInvariant } from '../helpers/assert-inventory-invariant.js';
import { createTestApp } from '../helpers/create-test-app.js';
import { createTestDataSource, truncateAllTables } from '../helpers/database.js';
import { insertCashier, insertTripWithTiers, minutesFromNow } from '../helpers/fixtures.js';
import {
    countRows,
    getPosPurchase,
    postLookup,
    postPosPurchase,
    postPurchase,
    purchaseBody,
    tierCounters,
} from '../helpers/purchases.js';

const BUYER_EMAIL = 'maria@example.com';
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
    channel?: string;
}

const bodyOf = (response: { body: unknown }) => response.body as ResponseBody;

describe('charge reconciliation', () => {
    let app: NestNodeApplication;
    let dataSource: DataSource;
    let gateway: MockPaymentGateway;
    let repository: PurchasesRepository;
    let finalization: ChargeFinalizationService;
    let expiry: ReservationExpiryService;
    let tripId: string;
    let chargesBefore = 0;

    beforeAll(async () => {
        app = await createTestApp();
        dataSource = await createTestDataSource();
        gateway = app.get<MockPaymentGateway>(PAYMENT_GATEWAY);
        repository = app.get(PurchasesRepository);
        finalization = app.get(ChargeFinalizationService);
        expiry = app.get(ReservationExpiryService);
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
            for (const secret of [BUYER_EMAIL, 'Maria', 'tok_success', 'SELECT', 'deadlock']) {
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

    describe('when recording the charge finds the purchase no longer pending', () => {
        /**
         * The lost acknowledgement: Transaction B really commits (tickets issued, seats sold) and the request
         * path then sees an error, as after a connection drop following COMMIT. The seam is the application's
         * DataSource: its second transaction (A is the first) resolves normally, then rejects.
         */
        function loseAcknowledgementOfTransactionB(): void {
            const appDataSource = app.get(DataSource);
            const original = appDataSource.transaction.bind(appDataSource) as (...args: unknown[]) => Promise<unknown>;
            let calls = 0;
            vi.spyOn(appDataSource, 'transaction').mockImplementation((...args: unknown[]) => {
                calls += 1;
                const result = original(...args);
                if (calls !== 2) {
                    return result;
                }
                return result.then(() => {
                    throw Object.assign(new Error('Connection terminated'), { name: 'QueryFailedError' });
                });
            });
        }

        /** Makes the guarded UPDATE of the charge record report "no row", after `change` altered the purchase. */
        function recordFindsPurchaseChanged(change: string): void {
            vi.spyOn(repository, 'recordSucceededCharge').mockImplementationOnce(async () => {
                await dataSource.query(change);
                return false;
            });
        }

        it('answers 201 for a purchase confirmed by a transaction whose acknowledgement was lost', async () => {
            loseAcknowledgementOfTransactionB();

            const response = await postPurchase(app, purchaseBody(tripId));

            expect(response.status).toBe(201);
            expect(response.body).toMatchObject({ status: 'CONFIRMED', channel: 'WEB' });
            expect(bodyOf(response).tickets).toHaveLength(1);
            const [stored] = await storedPurchases();
            expect(stored).toMatchObject({ status: 'CONFIRMED', payment_result: 'SUCCEEDED', refund_required: false });
            expect(await countRows(dataSource, 'tickets')).toBe(1);
            expect(await tierCounters(dataSource, tripId)).toEqual([
                { code: 'GENERAL', reserved: 0, sold: 1 },
                { code: 'PREFERRED', reserved: 0, sold: 0 },
            ]);
            expect(chargesMade()).toBe(1);
        });

        it('logs the confirmation and no refund for the lost acknowledgement', async () => {
            const log = vi.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
            loseAcknowledgementOfTransactionB();

            await postPurchase(app, purchaseBody(tripId));

            const events = log.mock.calls.map((call) => (call[0] as Record<string, unknown>).event);
            expect(events).toContain('purchase.confirmed');
            const warned = vi
                .mocked(Logger.prototype.warn)
                .mock.calls.map((call) => (call[0] as { event: string }).event);
            expect(warned).not.toContain('purchase.refund_required');
        });

        it('answers 202 when another writer already recorded the payment and the purchase is still pending', async () => {
            failTicketIssuingOnce();
            recordFindsPurchaseChanged(`UPDATE purchases SET payment_result = 'SUCCEEDED'`);

            const response = await postPurchase(app, purchaseBody(tripId));

            expect(response.status).toBe(202);
            expect(response.body).toMatchObject({ status: 'PENDING_PAYMENT' });
            const [stored] = await storedPurchases();
            expect(stored.refund_required).toBe(false);
            expect((await tierCounters(dataSource, tripId))[0]).toMatchObject({ reserved: 1, sold: 0 });
        });

        it('flags a refund and answers 409 when the reservation was expired meanwhile', async () => {
            failTicketIssuingOnce();
            recordFindsPurchaseChanged(
                `WITH expired AS (UPDATE purchases SET status = 'EXPIRED' RETURNING id)
                 UPDATE ticket_tiers SET reserved_count = 0`,
            );

            const response = await postPurchase(app, purchaseBody(tripId));

            expect(response.status).toBe(409);
            expect(bodyOf(response).code).toBe('PURCHASE_EXPIRED');
            const [stored] = await storedPurchases();
            expect(stored).toMatchObject({ status: 'EXPIRED', payment_result: 'SUCCEEDED', refund_required: true });
        });

        it('flags a refund for any other state a paid purchase cannot be in', async () => {
            failTicketIssuingOnce();
            recordFindsPurchaseChanged(
                `WITH failed AS (UPDATE purchases SET status = 'PAYMENT_FAILED' RETURNING id)
                 UPDATE ticket_tiers SET reserved_count = 0`,
            );

            const response = await postPurchase(app, purchaseBody(tripId));

            expect(response.status).toBe(409);
            expect((await storedPurchases())[0]).toMatchObject({ status: 'PAYMENT_FAILED', refund_required: true });
        });
    });

    describe('the finalization sweep', () => {
        async function deferredPurchase(quantity = 1): Promise<string> {
            failTicketIssuingOnce();
            const response = await postPurchase(
                app,
                purchaseBody(tripId, { items: [{ tierCode: 'GENERAL', quantity }] }),
            );
            expect(response.status).toBe(202);
            return bodyOf(response).folio;
        }

        it('confirms a charged purchase: tickets issued, seats moved from reserved to sold, visible to the web lookup', async () => {
            const folio = await deferredPurchase(2);

            expect(await finalization.finalizeCharged()).toBe(1);

            const [stored] = await storedPurchases();
            expect(stored).toMatchObject({ status: 'CONFIRMED', payment_result: 'SUCCEEDED', refund_required: false });
            expect(await tierCounters(dataSource, tripId)).toEqual([
                { code: 'GENERAL', reserved: 0, sold: 2 },
                { code: 'PREFERRED', reserved: 0, sold: 0 },
            ]);
            expect(await countRows(dataSource, 'tickets')).toBe(2);
            const lookup = await postLookup(app, { folio, email: BUYER_EMAIL });
            expect(lookup.status).toBe(200);
            expect(bodyOf(lookup)).toMatchObject({ status: 'CONFIRMED' });
            expect(bodyOf(lookup).tickets).toHaveLength(2);
            expect(chargesMade()).toBe(1);
            expect(await finalization.finalizeCharged()).toBe(0);
        });

        it('logs the finalization with the purchase fields only', async () => {
            const log = vi.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
            const folio = await deferredPurchase();

            await finalization.finalizeCharged();

            const entries = log.mock.calls.map((call) => call[0] as Record<string, unknown>);
            const finalized = entries.find((entry) => entry.event === 'purchase.finalized');
            expect(finalized).toMatchObject({ folio, channel: 'WEB' });
            expect(finalized).toHaveProperty('purchaseId');
            expect(JSON.stringify(finalized)).not.toMatch(/maria|tok_success/i);
        });

        it('never expires a paid purchase, and confirms it even after expires_at', async () => {
            await deferredPurchase();
            await dataSource.query(`UPDATE purchases SET expires_at = now() - interval '1 hour'`);

            expect(await expiry.expireStale(new Date())).toBe(0);

            expect((await storedPurchases())[0].status).toBe('PENDING_PAYMENT');
            expect((await tierCounters(dataSource, tripId))[0].reserved).toBe(1);
            expect(await finalization.finalizeCharged()).toBe(1);
            expect((await storedPurchases())[0].status).toBe('CONFIRMED');
            expect((await tierCounters(dataSource, tripId))[0]).toMatchObject({ reserved: 0, sold: 1 });
        });

        it('finalizes a deferred point-of-sale sale for its cashier, unmasked', async () => {
            await insertCashier(dataSource, { name: 'Ana', apiKey: POS_KEY });
            failTicketIssuingOnce();
            const response = await postPosPurchase(app, POS_KEY, purchaseBody(tripId));
            expect(response.status).toBe(202);

            expect(await finalization.finalizeCharged()).toBe(1);

            const read = await getPosPurchase(app, POS_KEY, bodyOf(response).folio);
            expect(read.status).toBe(200);
            expect(bodyOf(read)).toMatchObject({ status: 'CONFIRMED', channel: 'POS' });
            expect(bodyOf(read).tickets).toHaveLength(1);
        });

        it('confirms exactly once when two sweeps run at the same time', async () => {
            await deferredPurchase(3);

            const counts = await Promise.all([finalization.finalizeCharged(), finalization.finalizeCharged()]);

            expect(counts.reduce((total, count) => total + count, 0)).toBe(1);
            expect(await countRows(dataSource, 'tickets')).toBe(3);
            expect((await tierCounters(dataSource, tripId))[0]).toMatchObject({ reserved: 0, sold: 3 });
        });

        it('isolates a failing purchase: the others are finalized and the failure is logged', async () => {
            const poisoned = await deferredPurchase();
            const good = await deferredPurchase();
            const confirmation = app.get(PurchaseConfirmationService);
            const original = confirmation.confirmInTransaction.bind(confirmation);
            const poisonedRows: { id: string }[] = await dataSource.query(`SELECT id FROM purchases WHERE folio = $1`, [
                poisoned,
            ]);
            const poisonedId = poisonedRows[0].id;
            vi.spyOn(confirmation, 'confirmInTransaction').mockImplementation((manager, purchaseId, reference) => {
                if (purchaseId === poisonedId) {
                    return Promise.reject(Object.assign(new Error('SELECT broke'), { name: 'QueryFailedError' }));
                }
                return original(manager, purchaseId, reference);
            });

            expect(await finalization.finalizeCharged()).toBe(1);

            const byFolio = new Map((await storedPurchases()).map((row) => [row.folio, row.status]));
            expect(byFolio.get(good)).toBe('CONFIRMED');
            expect(byFolio.get(poisoned)).toBe('PENDING_PAYMENT');
            expect(await countRows(dataSource, 'tickets')).toBe(1);
            const errors = vi
                .mocked(Logger.prototype.error)
                .mock.calls.map((call) => call[0] as Record<string, unknown>);
            const failed = errors.find((entry) => entry.event === 'purchase.finalization_failed');
            expect(failed).toMatchObject({ folio: poisoned, errorType: 'QueryFailedError' });
            expect(JSON.stringify(failed)).not.toContain('SELECT');
        });

        it('ignores purchases that are not charged (UNKNOWN or no result)', async () => {
            await postPurchase(app, purchaseBody(tripId, { payment: { token: 'tok_timeout' } }));

            expect(await finalization.finalizeCharged()).toBe(0);
            expect((await storedPurchases())[0].status).toBe('PENDING_PAYMENT');
        });
    });
});
