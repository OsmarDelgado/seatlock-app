import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuthModule } from './auth/auth.module.js';
import { buildDataSourceOptions } from './config/database.config.js';
import { type EnvironmentVariables, validateEnv } from './config/env.validation.js';
import { HealthModule } from './health/health.module.js';
import { PaymentsModule } from './payments/payments.module.js';
import { PurchasesModule } from './purchases/purchases.module.js';
import { TripsModule } from './trips/trips.module.js';

const GLOBAL_THROTTLE_TTL_MS = 60_000;
const GLOBAL_THROTTLE_LIMIT = 100;

@Module({
    imports: [
        ConfigModule.forRoot({
            isGlobal: true,
            cache: true,
            envFilePath: ['.env', '../../.env'],
            validate: validateEnv,
        }),
        TypeOrmModule.forRootAsync({
            inject: [ConfigService],
            useFactory: (config: ConfigService<EnvironmentVariables, true>) =>
                buildDataSourceOptions({
                    DB_HOST: config.get('DB_HOST', { infer: true }),
                    DB_PORT: config.get('DB_PORT', { infer: true }),
                    DB_USER: config.get('DB_USER', { infer: true }),
                    DB_PASSWORD: config.get('DB_PASSWORD', { infer: true }),
                    DB_NAME: config.get('DB_NAME', { infer: true }),
                    DB_POOL_MAX: config.get('DB_POOL_MAX', { infer: true }),
                }),
        }),
        ThrottlerModule.forRootAsync({
            inject: [ConfigService],
            useFactory: (config: ConfigService<EnvironmentVariables, true>) => {
                const enabled = config.get('THROTTLE_ENABLED', { infer: true });
                return {
                    throttlers: [{ ttl: GLOBAL_THROTTLE_TTL_MS, limit: GLOBAL_THROTTLE_LIMIT }],
                    skipIf: () => !enabled,
                };
            },
        }),
        AuthModule,
        HealthModule,
        PaymentsModule,
        PurchasesModule,
        TripsModule,
    ],
    providers: [{ provide: APP_GUARD, useClass: ThrottlerGuard }],
})
export class AppModule {}
