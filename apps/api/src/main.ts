import 'reflect-metadata';
import { ConsoleLogger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import { type NestNodeApplication, NodeAdapter } from '@nestjs/platform-node';
import { AppModule } from './app.module.js';
import { configureApp, JSON_BODY_LIMIT } from './app.setup.js';
import { LogEvent } from './common/log-events.js';
import type { EnvironmentVariables } from './config/env.validation.js';

// nginx runs on the private Docker network: trust loopback and private ranges so
// req.ip (used by the throttler) is the client address taken from X-Forwarded-For.
const TRUSTED_PROXIES = ['loopback', 'uniquelocal'];

async function bootstrap(): Promise<void> {
    const logger = new ConsoleLogger({ json: true });
    const app = await NestFactory.create<NestNodeApplication>(
        AppModule,
        new NodeAdapter({ trustProxy: TRUSTED_PROXIES }),
        { logger },
    );
    app.useBodyParser('json', { limit: JSON_BODY_LIMIT });
    configureApp(app);
    app.enableShutdownHooks();

    const config = app.get<ConfigService<EnvironmentVariables, true>>(ConfigService);
    const port = config.get('PORT', { infer: true });
    await app.listen(port);
    logger.log({ event: LogEvent.AppStarted, port }, 'Bootstrap');
}

await bootstrap();
