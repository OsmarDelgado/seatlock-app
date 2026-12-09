import { ConsoleLogger } from '@nestjs/common';
import { LogEvent } from '../common/log-events.js';
import { dataSource, env } from './data-source.js';
import { decideSeedRun, SeedDecision } from './seeds/seed-gating.js';
import { resolveSeedOptions, seedDevelopmentData } from './seeds/development.seed.js';

const logger = new ConsoleLogger('Seed', { json: true });

async function runSeed(): Promise<void> {
    const decision = decideSeedRun(env);
    if (decision === SeedDecision.Skip) {
        logger.log({ event: LogEvent.SeedSkipped, reason: 'SEED_DEVELOPMENT_DATA is not true' });
        return;
    }
    if (decision === SeedDecision.RunInProduction) {
        logger.warn({
            event: LogEvent.SeedDevelopmentDataInProduction,
            message: 'Seeding demo trips and a development cashier with NODE_ENV=production',
        });
    }
    const options = resolveSeedOptions(env);
    await dataSource.initialize();
    try {
        const summary = await seedDevelopmentData(dataSource, options);
        logger.log({ event: LogEvent.SeedCompleted, ...summary });
    } finally {
        await dataSource.destroy();
    }
}

try {
    await runSeed();
} catch (error) {
    logger.error({ event: LogEvent.SeedFailed, message: error instanceof Error ? error.message : 'unknown' });
    process.exitCode = 1;
}
