import 'reflect-metadata';
import { beforeAll } from 'vitest';
import { createTestDataSource, truncateAllTables } from './helpers/database.js';

// Every E2E file starts from empty tables (the schema itself is built once in global-setup.ts).
beforeAll(async () => {
    const dataSource = await createTestDataSource();
    try {
        await truncateAllTables(dataSource);
    } finally {
        await dataSource.destroy();
    }
});
