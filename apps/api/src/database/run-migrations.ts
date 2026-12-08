import { ConsoleLogger } from '@nestjs/common';
import { LogEvent } from '../common/log-events.js';
import { dataSource } from './data-source.js';

const logger = new ConsoleLogger('Migrations', { json: true });

async function runMigrations(): Promise<void> {
    await dataSource.initialize();
    try {
        const applied = await dataSource.runMigrations({ transaction: 'each' });
        logger.log({ event: LogEvent.MigrationsCompleted, applied: applied.length });
    } finally {
        await dataSource.destroy();
    }
}

try {
    await runMigrations();
} catch (error) {
    logger.error({ event: LogEvent.MigrationsFailed, message: error instanceof Error ? error.message : 'unknown' });
    process.exitCode = 1;
}
