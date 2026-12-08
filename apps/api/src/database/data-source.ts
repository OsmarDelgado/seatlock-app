import 'reflect-metadata';
import { DataSource } from 'typeorm';
import { buildDataSourceOptions } from '../config/database.config.js';
import { validateEnv } from '../config/env.validation.js';

// The migrations and seed scripts run outside Nest, so this is the only API source file allowed to read process.env.
export const env = validateEnv(process.env);

export const dataSource = new DataSource(buildDataSourceOptions(env));
