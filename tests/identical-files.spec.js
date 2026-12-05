// @ts-check
// Files that both apps hold word for word. Until such a file is shared, a change to one copy is
// made to the other in the same pull request: these tests fail when the copies drift apart.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const APPS = ['sg-tag', 'video-tool'];

/** Identical in every app. */
const APP_FILES = [
  '.browserslistrc',
  '.editorconfig',
  '.prettierrc',
  'angular.json',
  'scripts/build-electron.ts',
  'stylelint.config.js',
  'tsconfig.app.json',
  'tsconfig.json',
  'tsconfig.preload.json',
  'tsconfig.spec.json',
];

/** Also copied to the root, which formats and edits the files outside the apps. */
const ROOT_FILES = ['.editorconfig', '.prettierrc'];

/** Also in the gallery, which builds the kit for the same browser as the apps. */
const GALLERY_FILES = ['.browserslistrc'];

/** @param {string} file Path from the repository root. */
const read = (file) => readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');

for (const file of APP_FILES) {
  test(`every app has the same ${file}`, () => {
    const [first, ...others] = APPS;
    for (const other of others) {
      assert.equal(
        read(`apps/${other}/${file}`),
        read(`apps/${first}/${file}`),
        `apps/${other}/${file} differs from apps/${first}/${file}`,
      );
    }
  });
}

for (const file of GALLERY_FILES) {
  test(`the gallery's ${file} is the apps' one`, () => {
    for (const app of APPS) {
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
    for (const app of APPS) {
      assert.equal(
        read(file),
        read(`apps/${app}/${file}`),
        `${file} differs from apps/${app}/${file}`,
      );
    }
  });
}
