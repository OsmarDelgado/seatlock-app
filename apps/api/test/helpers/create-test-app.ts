import type { DynamicModule, Type } from '@nestjs/common';
import { type NestNodeApplication, NodeAdapter } from '@nestjs/platform-node';
import { Test, type TestingModuleBuilder } from '@nestjs/testing';
import { AppModule } from '../../src/app.module.js';
import { configureApp, JSON_BODY_LIMIT } from '../../src/app.setup.js';

/**
 * Builds the application exactly like main.ts does, but on a testing module.
 * The adapter is passed explicitly so tests run on the same adapter as production.
 * Extra controllers let a test exercise global behavior (pipes, guards) on a throwaway route.
 * Extra imports provide what those controllers inject (for example, AuthModule for a route using PosApiKeyGuard).
 * `customize` is the seam for Nest testing overrides (for example, replacing PAYMENT_GATEWAY or CodeGenerator).
 */
export async function createTestApp(
    extraControllers: Type[] = [],
    customize: (builder: TestingModuleBuilder) => TestingModuleBuilder = (builder) => builder,
    extraImports: DynamicModule[] | Type[] = [],
): Promise<NestNodeApplication> {
    const moduleRef = await customize(
        Test.createTestingModule({
            imports: [AppModule, ...extraImports],
            controllers: extraControllers,
        }),
    ).compile();
    const app = moduleRef.createNestApplication<NestNodeApplication>(new NodeAdapter());
    app.useBodyParser('json', { limit: JSON_BODY_LIMIT });
    configureApp(app);
    await app.init();
    return app;
}
