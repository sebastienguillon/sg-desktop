// @ts-check
import eslint from '@eslint/js';
import prettier from 'eslint-config-prettier/flat';
import { defineConfig, globalIgnores } from 'eslint/config';
import tseslint from 'typescript-eslint';
import { createElectronKitEslintConfig } from '../../scripts/tooling/eslint.js';

export default createElectronKitEslintConfig({
  dirname: import.meta.dirname,
  plugins: { eslint, prettier, defineConfig, globalIgnores, tseslint },
});
