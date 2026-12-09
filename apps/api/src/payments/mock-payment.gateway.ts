import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { ChargeResult, type ChargeOutcome, type ChargeRequest, type PaymentGateway } from './payment-gateway.port.js';

export const MockPaymentToken = {
    Success: 'tok_success',
    Declined: 'tok_declined',
    Timeout: 'tok_timeout',
} as const;

const RESULT_BY_TOKEN: ReadonlyMap<string, ChargeResult> = new Map([
    [MockPaymentToken.Success, ChargeResult.Succeeded],
    [MockPaymentToken.Declined, ChargeResult.Declined],
    [MockPaymentToken.Timeout, ChargeResult.Unknown],
]);

/**
 * Deterministic stand-in for a payment provider. `tok_timeout` answers UNKNOWN immediately: the
 * `PAYMENT_TIMEOUT_MS` limit is enforced by the caller, not simulated here (ADR-013).
 */
@Injectable()
export class MockPaymentGateway implements PaymentGateway {
    private readonly outcomesByKey = new Map<string, ChargeOutcome>();
    private charges = 0;

    /** Real charges made; idempotent replays are not counted. */
    get chargeCount(): number {
        return this.charges;
    }

    charge(request: ChargeRequest): Promise<ChargeOutcome> {
        const previous = this.outcomesByKey.get(request.idempotencyKey);
        if (previous) {
            return Promise.resolve({ ...previous });
        }

        const outcome = this.decide(request.token);
        this.outcomesByKey.set(request.idempotencyKey, outcome);
        this.charges += 1;
        return Promise.resolve({ ...outcome });
    }

    private decide(token: string): ChargeOutcome {
        const result = RESULT_BY_TOKEN.get(token) ?? ChargeResult.Declined;
        if (result === ChargeResult.Succeeded) {
            return { result, reference: `mock_ch_${randomUUID()}` };
        }
        return { result };
    }
}
