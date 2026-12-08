import 'reflect-metadata';
import { createTestDataSource, recreatePublicSchema } from './helpers/database.js';

/** Runs once before the E2E suite: rebuilds the schema from the migrations. */
export default async function setup(): Promise<void> {
    const dataSource = await createTestDataSource();
    try {
        await recreatePublicSchema(dataSource);
        await dataSource.runMigrations({ transaction: 'each' });
    } finally {
        await dataSource.destroy();
    }
}
