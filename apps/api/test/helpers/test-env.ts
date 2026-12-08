/**
 * Environment shared by the E2E config, its global setup and the test helpers.
 * CI overrides the connection through DB_* variables; locally the dev compose defaults apply.
 */
export const testEnv: Record<string, string> = {
    NODE_ENV: 'test',
    DB_HOST: process.env.DB_HOST ?? 'localhost',
    DB_PORT: process.env.DB_PORT ?? '5432',
    DB_USER: process.env.DB_USER ?? 'seatlock',
    DB_PASSWORD: process.env.DB_PASSWORD ?? 'seatlock_dev_password',
    DB_NAME: process.env.DB_TEST_NAME ?? 'seatlock_test',
    DB_POOL_MAX: '20',
    JOBS_ENABLED: 'false',
    THROTTLE_ENABLED: 'false',
};
