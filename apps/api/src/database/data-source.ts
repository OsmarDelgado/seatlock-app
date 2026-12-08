import 'reflect-metadata';
import { DataSource } from 'typeorm';
import { buildDataSourceOptions } from '../config/database.config.js';
import { validateEnv } from '../config/env.validation.js';

// The migrations CLI runs outside Nest, so this is the only API source file allowed to read process.env.
export const dataSource = new DataSource(buildDataSourceOptions(validateEnv(process.env)));
