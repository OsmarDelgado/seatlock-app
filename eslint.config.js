import js from '@eslint/js';
import { defineConfig } from 'eslint/config';
import eslintConfigPrettier from 'eslint-config-prettier';
import globals from 'globals';
import tseslint from 'typescript-eslint';

export default defineConfig(
    {
        ignores: ['**/node_modules/**', '**/dist/**', '**/build/**', '**/coverage/**', 'odd/**', '.atl/**'],
    },
    js.configs.recommended,
    tseslint.configs.recommendedTypeChecked,
    {
        languageOptions: {
            parserOptions: {
                projectService: true,
                tsconfigRootDir: import.meta.dirname,
            },
            globals: {
                ...globals.node,
            },
        },
    },
    {
        files: ['**/*.js'],
        extends: [tseslint.configs.disableTypeChecked],
    },
    {
        files: ['apps/web/src/**/*.{ts,tsx}'],
        languageOptions: {
            globals: {
                ...globals.browser,
            },
        },
    },
    eslintConfigPrettier,
    {
        rules: {
            curly: ['error', 'all'],
            'no-nested-ternary': 'error',
            'no-console': 'error',
            'no-restricted-properties': [
                'error',
                {
                    object: 'process',
                    property: 'env',
                    message: 'Read configuration through ConfigService; see CLAUDE.md section 9.',
                },
            ],
        },
    },
    {
        files: [
            'apps/api/src/database/data-source.ts',
            'apps/api/vitest.config.ts',
            'apps/api/vitest.e2e.config.ts',
            'apps/api/test/**',
            'apps/web/vite.config.ts',
        ],
        rules: {
            'no-restricted-properties': 'off',
        },
    },
    {
        files: ['**/*.spec.ts', '**/*.e2e-spec.ts'],
        rules: {
            '@typescript-eslint/unbound-method': 'off',
        },
    },
);
