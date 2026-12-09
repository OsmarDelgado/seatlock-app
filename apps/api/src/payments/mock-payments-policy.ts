import { type EnvironmentVariables, NodeEnvironment } from '../config/env.validation.js';

type MockPaymentsEnv = Pick<EnvironmentVariables, 'NODE_ENV' | 'ALLOW_MOCK_PAYMENTS'>;

/** The mock gateway is always fine outside production; in production it needs an explicit opt-in. */
export function isMockPaymentsAllowed(env: MockPaymentsEnv): boolean {
    return env.NODE_ENV !== NodeEnvironment.Production || env.ALLOW_MOCK_PAYMENTS;
}

/** Fails startup instead of silently taking simulated payments in production. */
export function assertMockPaymentsAllowed(env: MockPaymentsEnv): void {
    if (!isMockPaymentsAllowed(env)) {
        throw new Error(
            'The only payment gateway is a simulation, and NODE_ENV=production refuses it by default. ' +
                'Set ALLOW_MOCK_PAYMENTS=true to run it knowingly, or wire a real payment gateway.',
        );
    }
}
