import { describe, expect, it } from 'vitest';
import { NodeEnvironment } from '../config/env.validation.js';
import { assertMockPaymentsAllowed, isMockPaymentsAllowed } from './mock-payments-policy.js';

describe('isMockPaymentsAllowed', () => {
    it.each([NodeEnvironment.Development, NodeEnvironment.Test])(
        'allows the mock in %s without the flag',
        (nodeEnv) => {
            expect(isMockPaymentsAllowed({ NODE_ENV: nodeEnv, ALLOW_MOCK_PAYMENTS: false })).toBe(true);
        },
    );

    it('refuses the mock in production without the flag', () => {
        expect(isMockPaymentsAllowed({ NODE_ENV: NodeEnvironment.Production, ALLOW_MOCK_PAYMENTS: false })).toBe(false);
    });

    it('allows the mock in production when the flag is set', () => {
        expect(isMockPaymentsAllowed({ NODE_ENV: NodeEnvironment.Production, ALLOW_MOCK_PAYMENTS: true })).toBe(true);
    });
});

describe('assertMockPaymentsAllowed', () => {
    it('names the variable and the remedy when production refuses the mock', () => {
        expect(() =>
            assertMockPaymentsAllowed({ NODE_ENV: NodeEnvironment.Production, ALLOW_MOCK_PAYMENTS: false }),
        ).toThrow(/ALLOW_MOCK_PAYMENTS.*production|production.*ALLOW_MOCK_PAYMENTS/);
    });

    it('does not throw when the mock is allowed', () => {
        expect(() =>
            assertMockPaymentsAllowed({ NODE_ENV: NodeEnvironment.Development, ALLOW_MOCK_PAYMENTS: false }),
        ).not.toThrow();
    });
});
