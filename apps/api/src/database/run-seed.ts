import { ConsoleLogger } from '@nestjs/common';
import { LogEvent } from '../common/log-events.js';
import { dataSource, env } from './data-source.js';
import { resolveSeedOptions, seedDevelopmentData } from './seeds/development.seed.js';

const logger = new ConsoleLogger('Seed', { json: true });

async function runSeed(): Promise<void> {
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
