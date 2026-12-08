import { DataSource, QueryFailedError } from 'typeorm';
import { expect } from 'vitest';
import { buildDataSourceOptions } from '../../src/config/database.config.js';
import { validateEnv } from '../../src/config/env.validation.js';
import { testEnv } from './test-env.js';

const MIGRATIONS_TABLE = 'migrations';

interface TableNameRow {
    tablename: string;
}

interface PgErrorFields {
    code?: string;
    constraint?: string;
}

/** Opens a connection to the E2E database with the same options the API uses. */
export async function createTestDataSource(): Promise<DataSource> {
    const dataSource = new DataSource(buildDataSourceOptions(validateEnv(testEnv)));
    return dataSource.initialize();
}

/** Drops every object in the public schema so migrations always start from scratch. */
export async function recreatePublicSchema(dataSource: DataSource): Promise<void> {
    await dataSource.query('DROP SCHEMA public CASCADE');
    await dataSource.query('CREATE SCHEMA public');
}

/** Empties every application table, keeping the migrations history. */
export async function truncateAllTables(dataSource: DataSource): Promise<void> {
    const rows: TableNameRow[] = await dataSource.query(
        `SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> $1`,
        [MIGRATIONS_TABLE],
    );
    if (rows.length === 0) {
        return;
    }
    const tables = rows.map((row) => `"${row.tablename}"`).join(', ');
    await dataSource.query(`TRUNCATE ${tables} RESTART IDENTITY CASCADE`);
}

/** Asserts that the action fails with the given Postgres error code and, optionally, constraint name. */
export async function expectPgError(action: Promise<unknown>, code: string, constraint?: string): Promise<void> {
    const error = await action.then(
        () => undefined,
        (reason: unknown) => reason,
    );
    expect(error, 'expected the query to fail').toBeInstanceOf(QueryFailedError);
    const fields = (error as QueryFailedError).driverError as PgErrorFields;
    expect(fields.code).toBe(code);
    if (constraint !== undefined) {
        expect(fields.constraint).toBe(constraint);
    }
}
