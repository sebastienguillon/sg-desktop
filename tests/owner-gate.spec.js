// @ts-check
// The owner gate (.github/scripts/owner-gate.js): what it counts as a change to the checks.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import {
  addedDisables,
  addedLines,
  changedCheckScripts,
  checkFiles,
  review,
  verdict,
} from '../.github/scripts/owner-gate.js';

test('flags the files that define a check', () => {
  const checks = [
    '.claude/settings.json',
    '.claude/hooks/guard.js',
    '.github/workflows/ci.yml',
    '.github/workflows/owner-gate.yml',
    '.github/scripts/owner-gate.js',
    '.github/dependabot.yml',
    'tests/identical-files.spec.js',
    'lefthook.yml',
    'commitlint.config.js',
    'apps/sg-tag/eslint.config.js',
    'packages/ui/eslint.config.mjs',
    'apps/video-tool/stylelint.config.js',
    '.prettierrc',
    'apps/sg-tag/.prettierrc',
    '.prettierignore',
    'apps/video-tool/.prettierignore',
    'apps/sg-tag/tsconfig.json',
    'apps/sg-tag/tsconfig.spec.json',
    'apps/video-tool/vitest.config.ts',
    'apps/sg-tag/angular.json',
  ];
  const others = [
    'AGENTS.md',
    'README.md',
    'package.json',
    'pnpm-lock.yaml',
    'pnpm-workspace.yaml',
    '.claude/settings.local.json',
    '.claude/skills/review/SKILL.md',
    'apps/sg-tag/package.json',
    'apps/sg-tag/src/main/window.spec.ts',
    'apps/sg-tag/src/renderer/app/app.ts',
    'apps/video-tool/scripts/build-electron.ts',
    'apps/sg-tag/docs/tests.md',
  ];
  assert.deepEqual(checkFiles([...checks, ...others]), checks);
});

test('flags the check scripts a package.json adds, changes or removes', () => {
  const json = (/** @type {Record<string, string>} */ scripts) => JSON.stringify({ scripts });
  const before = json({
    build: 'ng build',
    'format:check': 'prettier --check .',
    lint: 'eslint .',
    'lint:fix': 'eslint --fix .',
    test: 'pnpm test:renderer',
    'test:renderer': 'ng test',
    typecheck: 'tsc',
  });
  assert.deepEqual(changedCheckScripts(before, before), []);
  const after = json({
    build: 'ng build --verbose',
    'format:check': 'prettier --check .',
    lint: 'eslint . || true',
    'lint:fix': 'eslint --fix --quiet .',
    test: 'pnpm test:renderer',
    'test:electron': 'vitest run',
  });
  assert.deepEqual(changedCheckScripts(before, after), [
    'lint',
    'test:electron',
    'test:renderer',
    'typecheck',
  ]);
  assert.deepEqual(changedCheckScripts('', json({ test: 'vitest run' })), ['test']);
  assert.deepEqual(changedCheckScripts(json({ lint: 'eslint .' }), ''), ['lint']);
});

test('reads the added lines of a diff with their numbers', () => {
  const diff = [
    'diff --git a/src/a.ts b/src/a.ts',
    'index 1111111..2222222 100644',
    '--- a/src/a.ts',
    '+++ b/src/a.ts',
    '@@ -3 +3,2 @@ export class A {',
    '-  old();',
    '+  first();',
    '++++counter;',
    '@@ -10,2 +11 @@',
    '-  a();',
    '-  b();',
    '+  c();',
    'diff --git a/src/b.css b/src/b.css',
    'new file mode 100644',
    '--- /dev/null',
    '+++ b/src/b.css',
    '@@ -0,0 +1 @@',
    '+a {}',
    'diff --git a/src/gone.ts b/src/gone.ts',
    'deleted file mode 100644',
    '--- a/src/gone.ts',
    '+++ /dev/null',
    '@@ -1 +0,0 @@',
    '-gone();',
    '',
  ].join('\n');
  assert.deepEqual(addedLines(diff), [
    { file: 'src/a.ts', line: 3, text: '  first();' },
    { file: 'src/a.ts', line: 4, text: '+++counter;' },
    { file: 'src/a.ts', line: 11, text: '  c();' },
    { file: 'src/b.css', line: 1, text: 'a {}' },
  ]);
});

test('flags each comment that turns a check off, in code but not in Markdown', () => {
  const lines = [
    '// eslint-disable-next-line no-console',
    '/* eslint no-console: off */',
    '/* stylelint-disable color-no-hex */',
    '// @ts-ignore',
    '// @ts-nocheck',
    '// @ts-expect-error: the type is wrong',
    '<!-- prettier-ignore -->',
    "it.skip('opens', () => {});",
    "describe.only('the grid', () => {});",
    "it.skipIf(!ffmpeg)('encodes', () => {});",
    'const eslint = config;',
  ];
  const fileDiff = (/** @type {string} */ file) =>
    [
      `--- a/${file}`,
      `+++ b/${file}`,
      `@@ -0,0 +1,${lines.length} @@`,
      ...lines.map((l) => `+${l}`),
    ].join('\n');
  const names = addedDisables(fileDiff('src/a.ts')).map(({ line, name }) => `${line} ${name}`);
  assert.deepEqual(names, [
    '1 eslint-disable',
    '2 an ESLint configuration comment',
    '3 stylelint-disable',
    '4 @ts-ignore',
    '5 @ts-nocheck',
    '6 @ts-expect-error',
    '7 prettier-ignore',
    '8 a skipped or focused test',
    '9 a skipped or focused test',
  ]);
  assert.deepEqual(addedDisables(fileDiff('AGENTS.md')), []);
});

test('needs the label only when something changes the checks', () => {
  const none = { files: [], scripts: [], disables: [] };
  assert.deepEqual(verdict(none, []), { reasons: [], approved: false });
  const found = {
    files: ['lefthook.yml'],
    scripts: [{ file: 'apps/sg-tag/package.json', names: ['lint', 'test'] }],
    disables: [{ file: 'src/a.ts', line: 4, name: '@ts-ignore' }],
  };
  const { reasons, approved } = verdict(found, ['enhancement']);
  assert.equal(approved, false);
  assert.deepEqual(
    reasons.map(({ text }) => text),
    [
      'Changes lefthook.yml',
      'Changes the lint, test scripts of apps/sg-tag/package.json',
      'Adds @ts-ignore at src/a.ts:4',
    ],
  );
  assert.equal(verdict(found, ['enhancement', 'owner-approved']).approved, true);
});

test('reviews the commits of a pull request against its base', (t) => {
  const repo = mkdtempSync(join(tmpdir(), 'owner-gate-'));
  t.after(() => rmSync(repo, { recursive: true, force: true }));
  // A throwaway repository: no hooks, signing or user configuration of the machine applies.
  const git = (/** @type {string[]} */ ...args) =>
    execFileSync(
      'git',
      [
        '-c',
        `core.hooksPath=${join(repo, 'no-hooks')}`,
        '-c',
        'commit.gpgsign=false',
        '-c',
        'user.name=Owner gate test',
        '-c',
        'user.email=owner-gate@example.com',
        ...args,
      ],
      { cwd: repo, encoding: 'utf8' },
    );
  const write = (/** @type {Record<string, string>} */ files) => {
    for (const [path, text] of Object.entries(files)) {
      mkdirSync(dirname(join(repo, path)), { recursive: true });
      writeFileSync(join(repo, path), text);
    }
  };
  const commit = (/** @type {string} */ message) => {
    git('add', '--all');
    git('commit', '--quiet', '--message', message);
    return git('rev-parse', 'HEAD').trim();
  };

  git('init', '--quiet', '--initial-branch=master');
  write({
    'package.json': JSON.stringify({ scripts: { lint: 'eslint .', build: 'tsc' } }),
    'eslint.config.js': 'export default [];\n',
    'src/a.ts': 'export const a = 1;\n',
    'src/old/b.ts': '// prettier-ignore\nexport const b = [1,2];\n',
  });
  const base = commit('base');

  git('checkout', '--quiet', '-b', 'plain');
  write({
    'package.json': JSON.stringify({ scripts: { lint: 'eslint .', build: 'tsc -b' } }),
    'src/a.ts': 'export const a = 2;\n',
  });
  git('mv', 'src/old/b.ts', 'src/b.ts');
  const plain = commit('plain');
  assert.deepEqual(review({ base, head: plain, cwd: repo }), {
    files: [],
    scripts: [],
    disables: [],
  });

  git('checkout', '--quiet', '-b', 'checks', base);
  write({
    'package.json': JSON.stringify({ scripts: { lint: 'eslint . --quiet', build: 'tsc' } }),
    'src/a.ts': '// @ts-expect-error: wrong\nexport const a = 1;\n',
  });
  git('mv', 'eslint.config.js', 'eslint.config.old.js');
  const checks = commit('checks');
  // The base moves on after the branch starts: only the branch's own commits count.
  git('checkout', '--quiet', 'master');
  write({ 'lefthook.yml': 'pre-commit: {}\n' });
  const later = commit('later');
  assert.deepEqual(review({ base: later, head: checks, cwd: repo }), {
    files: ['eslint.config.js'],
    scripts: [{ file: 'package.json', names: ['lint'] }],
    disables: [{ file: 'src/a.ts', line: 1, name: '@ts-expect-error' }],
  });
});
