// @ts-check
// Files that two or more apps hold word for word. Until such a file is shared, a change to one
// copy is made to every other copy in the same pull request: these tests fail when the copies drift
// apart.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

/** @type {readonly [string, ...string[]]} */
const ALL_APPS = ['sg-tag', 'video-tool', 'video-db'];

/**
 * Each group: files that every app it names holds word for word.
 * @type {readonly { apps: readonly [string, ...string[]]; files: readonly string[] }[]}
 */
const GROUPS = [
  {
    apps: ALL_APPS,
    files: [
      '.browserslistrc',
      '.editorconfig',
      '.prettierignore',
      '.prettierrc',
      'scripts/build-electron.ts',
      'src/renderer/main.ts',
      'src/shared/log.ts',
      'tsconfig.app.json',
      'tsconfig.base.json',
      'tsconfig.json',
      'tsconfig.preload.json',
      'tsconfig.spec.json',
    ],
  },
  // VideoDB joins once it uses the kit's base CSS and stylelint.
  { apps: ['sg-tag', 'video-tool'], files: ['angular.json', 'stylelint.config.js'] },
  // Until the shared kit takes them.
  {
    apps: ['sg-tag', 'video-db'],
    files: [
      'scripts/electron-node.ts',
      'src/main/menu.ts',
      'src/main/zoom.spec.ts',
      'src/main/zoom.ts',
      'src/renderer/app/app.config.ts',
      'src/renderer/app/app.css',
      'src/renderer/app/ui/format/duration-pipe.ts',
      'src/shared/async.spec.ts',
      'src/shared/async.ts',
      'src/shared/rpc.spec.ts',
      'src/shared/rpc.ts',
      'tsconfig.node.json',
      'vitest.config.ts',
    ],
  },
];

/** Also copied to the root, which formats and edits the files outside the apps. */
const ROOT_FILES = ['.editorconfig', '.prettierrc'];

/** Also in the gallery, which builds the kit for the same browser as the apps. */
const GALLERY_FILES = ['.browserslistrc'];

/** @param {string} file Path from the repository root. */
const read = (file) => readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');

for (const { apps, files } of GROUPS) {
  for (const file of files) {
    test(`${apps.join(', ')} have the same ${file}`, () => {
      const [first, ...others] = apps;
      for (const other of others) {
        assert.equal(
          read(`apps/${other}/${file}`),
          read(`apps/${first}/${file}`),
          `apps/${other}/${file} differs from apps/${first}/${file}`,
        );
      }
    });
  }
}

for (const file of GALLERY_FILES) {
  test(`the gallery's ${file} is the apps' one`, () => {
    for (const app of ALL_APPS) {
      assert.equal(
        read(`apps/gallery/${file}`),
        read(`apps/${app}/${file}`),
        `apps/gallery/${file} differs from apps/${app}/${file}`,
      );
    }
  });
}

for (const file of ROOT_FILES) {
  test(`the root ${file} is the apps' one`, () => {
    for (const app of ALL_APPS) {
      assert.equal(
        read(file),
        read(`apps/${app}/${file}`),
        `${file} differs from apps/${app}/${file}`,
      );
    }
  });
}
