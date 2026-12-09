import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { EnvironmentVariables } from '../config/env.validation.js';
import { MockPaymentGateway } from './mock-payment.gateway.js';
import { assertMockPaymentsAllowed } from './mock-payments-policy.js';
import { PAYMENT_GATEWAY } from './payment-gateway.port.js';

@Module({
    providers: [
        {
            provide: PAYMENT_GATEWAY,
            inject: [ConfigService],
            useFactory: (config: ConfigService<EnvironmentVariables, true>) => {
                assertMockPaymentsAllowed({
                    NODE_ENV: config.get('NODE_ENV', { infer: true }),
                    ALLOW_MOCK_PAYMENTS: config.get('ALLOW_MOCK_PAYMENTS', { infer: true }),
                });
                return new MockPaymentGateway();
            },
        },
    ],
    exports: [PAYMENT_GATEWAY],
})
export class PaymentsModule {}
