import { type INestApplication, ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import helmet from 'helmet';
import { type EnvironmentVariables, NodeEnvironment } from './config/env.validation.js';

export const GLOBAL_PREFIX = 'api';
export const JSON_BODY_LIMIT = '16kb';
const DOCS_PATH = `${GLOBAL_PREFIX}/docs`;

/**
 * Adapter-agnostic application setup shared by main.ts and the E2E test helper.
 * Adapter-specific options (body parser limit, trust proxy) stay with the adapter.
 */
export function configureApp(app: INestApplication): void {
    app.use(helmet());
    app.setGlobalPrefix(GLOBAL_PREFIX);
    app.useGlobalPipes(
        new ValidationPipe({
            whitelist: true,
            forbidNonWhitelisted: true,
            transform: true,
            forbidUnknownValues: true,
            transformOptions: { enableImplicitConversion: false },
        }),
    );

    const config = app.get<ConfigService<EnvironmentVariables, true>>(ConfigService);
    if (config.get('NODE_ENV', { infer: true }) !== NodeEnvironment.Production) {
        const document = new DocumentBuilder().setTitle('Seatlock API').setVersion('0.0.0').build();
        SwaggerModule.setup(DOCS_PATH, app, () => SwaggerModule.createDocument(app, document));
    }
}
