import { ConfigModule } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { describe, expect, it } from 'vitest';
import { validateEnv } from '../config/env.validation.js';
import { MockPaymentGateway } from './mock-payment.gateway.js';
import { PAYMENT_GATEWAY, type PaymentGateway } from './payment-gateway.port.js';
import { PaymentsModule } from './payments.module.js';

const requiredVars = { DB_HOST: 'localhost', DB_USER: 'seatlock', DB_PASSWORD: 'secret', DB_NAME: 'seatlock' };

/** Compiles the real PaymentsModule on a configuration built from `raw` only (no .env file, no process.env). */
function compileWith(raw: Record<string, string>): Promise<unknown> {
    return Test.createTestingModule({
        imports: [
            ConfigModule.forRoot({
                isGlobal: true,
                ignoreEnvFile: true,
                validate: () => validateEnv({ ...requiredVars, ...raw }),
            }),
            PaymentsModule,
        ],
    }).compile();
}

describe('PaymentsModule', () => {
    it('refuses to initialise in production without ALLOW_MOCK_PAYMENTS', async () => {
        await expect(compileWith({ NODE_ENV: 'production' })).rejects.toThrow(/ALLOW_MOCK_PAYMENTS/);
    });

    it('refuses to initialise in production when ALLOW_MOCK_PAYMENTS is false', async () => {
        await expect(compileWith({ NODE_ENV: 'production', ALLOW_MOCK_PAYMENTS: 'false' })).rejects.toThrow(
            /ALLOW_MOCK_PAYMENTS/,
        );
    });

    it('initialises in production when ALLOW_MOCK_PAYMENTS is true', async () => {
        const moduleRef = (await compileWith({ NODE_ENV: 'production', ALLOW_MOCK_PAYMENTS: 'true' })) as {
            get: <T>(token: symbol) => T;
        };

        expect(moduleRef.get<PaymentGateway>(PAYMENT_GATEWAY)).toBeInstanceOf(MockPaymentGateway);
    });

    it('initialises outside production without the flag', async () => {
        await expect(compileWith({ NODE_ENV: 'development' })).resolves.toBeDefined();
    });
});
