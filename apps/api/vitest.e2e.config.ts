import swc from 'unplugin-swc';
import { defineConfig } from 'vitest/config';
import { testEnv } from './test/helpers/test-env.js';

export default defineConfig({
    plugins: [swc.vite({ module: { type: 'es6' } })],
    test: {
        environment: 'node',
        globalSetup: ['test/global-setup.ts'],
        setupFiles: ['test/setup-e2e.ts'],
        include: ['test/e2e/**/*.e2e-spec.ts'],
        fileParallelism: false,
        testTimeout: 15_000,
        hookTimeout: 30_000,
        env: testEnv,
    },
});
