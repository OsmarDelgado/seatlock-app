export const ChargeResult = {
    Succeeded: 'SUCCEEDED',
    Declined: 'DECLINED',
    Unknown: 'UNKNOWN',
} as const;

export type ChargeResult = (typeof ChargeResult)[keyof typeof ChargeResult];

export interface ChargeRequest {
    amountCents: number;
    currency: string;
    /** The provider must charge at most once per key and replay the first outcome for repeats. */
    idempotencyKey: string;
    token: string;
}

export interface ChargeOutcome {
    result: ChargeResult;
    /** Provider reference, present only when the charge succeeded. */
    reference?: string;
}

export interface PaymentGateway {
    charge(request: ChargeRequest): Promise<ChargeOutcome>;
}

export const PAYMENT_GATEWAY = Symbol('PAYMENT_GATEWAY');
