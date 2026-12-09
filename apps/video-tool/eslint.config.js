// @ts-check
import eslint from '@eslint/js';
import angular from 'angular-eslint';
import prettier from 'eslint-config-prettier/flat';
import { defineConfig, globalIgnores } from 'eslint/config';
import tseslint from 'typescript-eslint';
import { createElectronAppEslintConfig } from '../../scripts/tooling/eslint.js';

export default createElectronAppEslintConfig({
  name: 'video-tool',
  dirname: import.meta.dirname,
  hasWorker: false,
  plugins: { eslint, angular, prettier, defineConfig, globalIgnores, tseslint },
});
