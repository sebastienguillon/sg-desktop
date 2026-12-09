// @ts-check
// Files that two or more apps hold word for word. Until such a file is shared, a change to one
// copy is made to every other copy in the same pull request: these tests fail when the copies drift
// apart.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import {
  listElectronAppNames,
  listWorkerAppNames,
  listWorkspaceApps,
} from '../scripts/tooling/workspace.js';

/** @type {readonly string[]} */
const ALL_APPS = listElectronAppNames();

/** @type {readonly string[]} */
const WORKER_APPS = listWorkerAppNames();

/**
 * Each group: files that every app it names holds word for word.
 * @type {readonly { apps: readonly string[]; files: readonly string[] }[]}
 */
const GROUPS = [
  {
    apps: ALL_APPS,
    files: [
      '.browserslistrc',
      '.editorconfig',
      '.prettierignore',
      '.prettierrc',
      'angular.json',
      'scripts/build-electron.ts',
      'src/renderer/main.ts',
      'stylelint.config.js',
      'tsconfig.app.json',
      'tsconfig.base.json',
      'tsconfig.json',
      'tsconfig.preload.json',
      'tsconfig.spec.json',
    ],
  },
  // Shared between Electron apps with a worker (until the kit takes them, or because they need better-sqlite3).
  {
    apps: WORKER_APPS,
    files: [
      'scripts/electron-node.ts',
      'src/renderer/app/app.config.ts',
      'src/renderer/app/app.css',
      'src/worker/database/backup.spec.ts',
      'src/worker/database/backup.ts',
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

test('every workspace app package name matches its folder name', () => {
  const apps = listWorkspaceApps();
  assert.ok(apps.length > 0);
  for (const app of apps) {
    assert.equal(app.name, app.dir, `apps/${app.dir}/package.json name must match folder name`);
  }
});

for (const { apps, files } of GROUPS) {
  const [first, ...others] = apps;
  if (first === undefined) {
    continue;
  }
  for (const file of files) {
    test(`${apps.join(', ')} have the same ${file}`, () => {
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
