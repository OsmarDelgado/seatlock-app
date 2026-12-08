import type { DataSourceOptions } from 'typeorm';
import { ENTITIES } from '../database/entities.js';
import { InitialSchema1796601600000 } from '../database/migrations/1796601600000-initial-schema.js';
import type { EnvironmentVariables } from './env.validation.js';

export type DatabaseEnv = Pick<
    EnvironmentVariables,
    'DB_HOST' | 'DB_PORT' | 'DB_USER' | 'DB_PASSWORD' | 'DB_NAME' | 'DB_POOL_MAX'
>;

const CONNECTION_TIMEOUT_MS = 5_000;

/**
 * Single source of the TypeORM options, shared by the Nest module and the migrations CLI.
 * Entities and migrations are explicit arrays (no globs).
 */
export function buildDataSourceOptions(env: DatabaseEnv): DataSourceOptions {
    return {
        type: 'postgres',
        host: env.DB_HOST,
        port: env.DB_PORT,
        username: env.DB_USER,
        password: env.DB_PASSWORD,
        database: env.DB_NAME,
        synchronize: false,
        entities: ENTITIES,
        migrations: [InitialSchema1796601600000],
        extra: {
            max: env.DB_POOL_MAX,
            connectionTimeoutMillis: CONNECTION_TIMEOUT_MS,
        },
    };
}
