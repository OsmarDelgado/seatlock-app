import swc from 'unplugin-swc';
import { defineConfig } from 'vitest/config';

export default defineConfig({
    plugins: [swc.vite({ module: { type: 'es6' } })],
    test: {
        environment: 'node',
        setupFiles: ['test/setup.ts'],
        include: ['test/e2e/**/*.e2e-spec.ts'],
        fileParallelism: false,
        testTimeout: 15_000,
        hookTimeout: 30_000,
        env: {
            NODE_ENV: 'test',
            DB_HOST: process.env.DB_HOST ?? 'localhost',
            DB_PORT: process.env.DB_PORT ?? '5432',
            DB_USER: process.env.DB_USER ?? 'seatlock',
            DB_PASSWORD: process.env.DB_PASSWORD ?? 'seatlock_dev_password',
            DB_NAME: process.env.DB_TEST_NAME ?? 'seatlock_test',
            DB_POOL_MAX: '20',
            JOBS_ENABLED: 'false',
            THROTTLE_ENABLED: 'false',
        },
    },
});
