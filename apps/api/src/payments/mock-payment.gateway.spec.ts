import { beforeEach, describe, expect, it } from 'vitest';
import { MockPaymentGateway, MockPaymentToken } from './mock-payment.gateway.js';
import { ChargeResult, type ChargeRequest } from './payment-gateway.port.js';

function chargeRequest(overrides: Partial<ChargeRequest> = {}): ChargeRequest {
    return {
        amountCents: 45_000,
        currency: 'MXN',
        idempotencyKey: 'purchase:3f1c2a4e-0000-4000-8000-000000000001',
        token: MockPaymentToken.Success,
        ...overrides,
    };
}

describe('MockPaymentGateway', () => {
    let gateway: MockPaymentGateway;

    beforeEach(() => {
        gateway = new MockPaymentGateway();
    });

    it('succeeds for tok_success and returns a reference', async () => {
        const outcome = await gateway.charge(chargeRequest());

        expect(outcome.result).toBe(ChargeResult.Succeeded);
        expect(outcome.reference).toEqual(expect.any(String));
        expect(outcome.reference).not.toBe('');
    });

    it('declines tok_declined without a reference', async () => {
        const outcome = await gateway.charge(chargeRequest({ token: MockPaymentToken.Declined }));

        expect(outcome).toEqual({ result: ChargeResult.Declined });
    });

    it('answers UNKNOWN for tok_timeout', async () => {
        const outcome = await gateway.charge(chargeRequest({ token: MockPaymentToken.Timeout }));

        expect(outcome).toEqual({ result: ChargeResult.Unknown });
    });

    it('declines any other token', async () => {
        for (const token of ['tok_other', '', 'TOK_SUCCESS']) {
            const outcome = await gateway.charge(chargeRequest({ token, idempotencyKey: `purchase:${token}` }));

            expect(outcome).toEqual({ result: ChargeResult.Declined });
        }
    });

    it('gives every successful charge its own reference', async () => {
        const first = await gateway.charge(chargeRequest({ idempotencyKey: 'purchase:a' }));
        const second = await gateway.charge(chargeRequest({ idempotencyKey: 'purchase:b' }));

        expect(first.reference).not.toBe(second.reference);
    });

    it('replays the first outcome for a repeated idempotency key without charging again', async () => {
        const first = await gateway.charge(chargeRequest());
        const replay = await gateway.charge(chargeRequest({ token: MockPaymentToken.Declined }));

        expect(replay).toEqual(first);
        expect(gateway.chargeCount).toBe(1);
    });

    it('counts every distinct idempotency key as a real charge', async () => {
        await gateway.charge(chargeRequest({ idempotencyKey: 'purchase:a' }));
        await gateway.charge(chargeRequest({ idempotencyKey: 'purchase:b', token: MockPaymentToken.Declined }));
        await gateway.charge(chargeRequest({ idempotencyKey: 'purchase:c', token: MockPaymentToken.Timeout }));

        expect(gateway.chargeCount).toBe(3);
    });

    it('starts with no charges', () => {
        expect(gateway.chargeCount).toBe(0);
    });
});
