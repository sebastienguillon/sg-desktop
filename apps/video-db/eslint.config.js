// @ts-check
import eslint from '@eslint/js';
import angular from 'angular-eslint';
import prettier from 'eslint-config-prettier/flat';
import { defineConfig, globalIgnores } from 'eslint/config';
import tseslint from 'typescript-eslint';
import { createElectronAppEslintConfig } from '../../scripts/tooling/eslint.js';

export default createElectronAppEslintConfig({
  name: 'video-db',
  dirname: import.meta.dirname,
  hasWorker: true,
  workerEntryElectron: true,
  // The only renderer files allowed to import part of a kit-only package; the owner approves edits.
  kitOnlyAllowlist: [
    {
      files: [
        'src/renderer/app/browser/file-list/file-list.ts',
        'src/renderer/app/films/film-grid/film-grid.ts',
        'src/renderer/app/films/film-list/film-list.ts',
        'src/renderer/app/people/person-list/person-list.ts',
        'src/renderer/app/series/show-list/show-list.ts',
        'src/renderer/app/ui/rows/row-navigation.ts',
      ],
      imports: ['@angular/cdk/scrolling'],
    },
  ],
  plugins: { eslint, angular, prettier, defineConfig, globalIgnores, tseslint },
});
