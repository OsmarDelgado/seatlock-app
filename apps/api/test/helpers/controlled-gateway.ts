import { type ChargeOutcome, ChargeResult, type PaymentGateway } from '../../src/payments/payment-gateway.port.js';

/** A gateway that holds every charge until the test opens it, to keep a request in flight. */
export class ControlledGateway implements PaymentGateway {
    charges = 0;
    private release: () => void = () => undefined;
    private signalStarted: () => void = () => undefined;
    readonly started = new Promise<void>((resolve) => {
        this.signalStarted = resolve;
    });
    private readonly gate = new Promise<void>((resolve) => {
        this.release = resolve;
    });

    /** `result` is what the held charge answers once the gate opens. */
    constructor(private readonly result: ChargeResult = ChargeResult.Succeeded) {}

    private readonly chargeWaiters: { count: number; resolve: () => void }[] = [];

    /** Resolves once at least `count` charges are being held, so a test knows that many requests are in flight. */
    whenCharged(count: number): Promise<void> {
        if (this.charges >= count) {
            return Promise.resolve();
        }
        return new Promise<void>((resolve) => {
            this.chargeWaiters.push({ count, resolve });
        });
    }

    async charge(): Promise<ChargeOutcome> {
        this.charges += 1;
        this.signalStarted();
        for (const waiter of this.chargeWaiters) {
            if (this.charges >= waiter.count) {
                waiter.resolve();
            }
        }
        await this.gate;
        if (this.result === ChargeResult.Succeeded) {
            return { result: this.result, reference: 'ref_controlled' };
        }
        return { result: this.result };
    }

    open(): void {
        this.release();
    }
}
