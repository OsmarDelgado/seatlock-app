import { type INestApplication, ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { HttpAdapterHost } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import helmet from 'helmet';
import { ProblemDetailsFilter } from './common/problem-details.filter.js';
import { requestIdMiddleware } from './common/request-id.middleware.js';
import { validationExceptionFactory } from './common/validation-exception.factory.js';
import { type EnvironmentVariables, NodeEnvironment } from './config/env.validation.js';

export const GLOBAL_PREFIX = 'api';
export const JSON_BODY_LIMIT = '16kb';
const DOCS_PATH = `${GLOBAL_PREFIX}/docs`;

/**
 * Adapter-agnostic application setup shared by main.ts and the E2E test helper.
 * Adapter-specific options (body parser limit, trust proxy) stay with the adapter.
 */
export function configureApp(app: INestApplication): void {
    app.use(requestIdMiddleware);
    app.use(helmet());
    app.setGlobalPrefix(GLOBAL_PREFIX);
    app.useGlobalFilters(new ProblemDetailsFilter(app.get(HttpAdapterHost)));
    app.useGlobalPipes(
        new ValidationPipe({
            whitelist: true,
            forbidNonWhitelisted: true,
            transform: true,
            forbidUnknownValues: true,
            transformOptions: { enableImplicitConversion: false },
            exceptionFactory: validationExceptionFactory,
        }),
    );

    const config = app.get<ConfigService<EnvironmentVariables, true>>(ConfigService);
    if (config.get('NODE_ENV', { infer: true }) !== NodeEnvironment.Production) {
        const document = new DocumentBuilder().setTitle('Seatlock API').setVersion('0.0.0').build();
        SwaggerModule.setup(DOCS_PATH, app, () => SwaggerModule.createDocument(app, document));
    }
}
