// @ts-check
import eslint from '@eslint/js';
import angular from 'angular-eslint';
import prettier from 'eslint-config-prettier/flat';
import { defineConfig, globalIgnores } from 'eslint/config';
import tseslint from 'typescript-eslint';
import { createElectronAppEslintConfig } from '../../scripts/tooling/eslint.js';

export default createElectronAppEslintConfig({
  name: 'sg-tag',
  dirname: import.meta.dirname,
  hasWorker: true,
  // The only renderer files allowed to import part of a kit-only package; the owner approves edits.
  kitOnlyAllowlist: [
    {
      files: [
        'src/renderer/app/browser/file-grid/file-grid.ts',
        'src/renderer/app/tags/tags-page.ts',
      ],
      imports: ['@angular/cdk/scrolling'],
    },
  ],
  plugins: { eslint, angular, prettier, defineConfig, globalIgnores, tseslint },
});
