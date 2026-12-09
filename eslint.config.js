// @ts-check
// Repository-level scripts, hooks and tests outside apps/ and packages/.
import eslint from '@eslint/js';
import prettier from 'eslint-config-prettier/flat';
import { defineConfig, globalIgnores } from 'eslint/config';
import tseslint from 'typescript-eslint';
import { BASE_TS_RULES } from './scripts/tooling/eslint.js';

const nodeGlobals = {
  URL: 'readonly',
  console: 'readonly',
  process: 'readonly',
};

const commonJsGlobals = {
  ...nodeGlobals,
  exports: 'writable',
  module: 'readonly',
  require: 'readonly',
};

export default defineConfig(
  globalIgnores(['apps/', 'packages/', 'dist/', 'release/', 'coverage/', '.angular/']),

  {
    name: 'repo/typescript',
    files: ['**/*.{ts,js,cjs,mjs}'],
    extends: [
      eslint.configs.recommended,
      tseslint.configs.strictTypeChecked,
      tseslint.configs.stylisticTypeChecked,
      prettier,
    ],
    languageOptions: {
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
    linterOptions: {
      reportUnusedDisableDirectives: 'error',
      reportUnusedInlineConfigs: 'error',
    },
    rules: /** @type {import('eslint').Linter.RulesRecord} */ (BASE_TS_RULES),
  },
  {
    name: 'repo/javascript',
    files: ['**/*.{js,mjs}'],
    extends: [tseslint.configs.disableTypeChecked],
    languageOptions: {
      globals: nodeGlobals,
    },
    rules: {
      '@typescript-eslint/explicit-module-boundary-types': 'off',
    },
  },
  {
    name: 'repo/commonjs',
    files: ['**/*.cjs'],
    extends: [tseslint.configs.disableTypeChecked],
    languageOptions: {
      sourceType: 'commonjs',
      globals: commonJsGlobals,
    },
    rules: {
      '@typescript-eslint/explicit-module-boundary-types': 'off',
      '@typescript-eslint/no-require-imports': 'off',
    },
  },
  {
    name: 'repo/cli-scripts',
    files: ['scripts/**/*.ts', '.github/scripts/**/*.{js,cjs}', '.claude/hooks/**/*.js'],
    rules: {
      'no-console': 'off',
    },
  },
);
