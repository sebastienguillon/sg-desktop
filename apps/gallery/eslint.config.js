// @ts-check
import eslint from '@eslint/js';
import angular from 'angular-eslint';
import prettier from 'eslint-config-prettier/flat';
import { defineConfig, globalIgnores } from 'eslint/config';
import tseslint from 'typescript-eslint';
import { createGalleryEslintConfig } from '../../scripts/tooling/eslint.js';

export default createGalleryEslintConfig({
  dirname: import.meta.dirname,
  plugins: { eslint, angular, prettier, defineConfig, globalIgnores, tseslint },
});
