// @ts-check
// Unit tests for the shared monorepo tooling under scripts/tooling/: workspace discovery, CI
// scope computation, dynamic hook planning, and ESLint/Stylelint config factories.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { computeCiScope } from '../scripts/tooling/ci-scope.js';
import {
  createElectronAppEslintConfig,
  createElectronKitEslintConfig,
  createGalleryEslintConfig,
  createUiKitEslintConfig,
} from '../scripts/tooling/eslint.js';
import { planPreCommit, planPrePush, resolvePnpmOnPath } from '../scripts/tooling/hooks.js';
import {
  createAppStylelintConfig,
  createUiKitStylelintConfig,
  extractKitClasses,
} from '../scripts/tooling/stylelint.js';
import {
  listAppNames,
  listElectronAppNames,
  listPackageNames,
  listWorkerAppNames,
  listWorkspaceApps,
  listWorkspacePackages,
  REPO_ROOT,
} from '../scripts/tooling/workspace.js';

/**
 * Writes a tree of relative file paths into `root`.
 * @param {string} root
 * @param {Record<string, string>} files
 */
function writeTree(root, files) {
  for (const [rel, content] of Object.entries(files)) {
    const full = path.join(root, rel);
    mkdirSync(path.dirname(full), { recursive: true });
    writeFileSync(full, content, 'utf8');
  }
}

/** @returns {import('../scripts/tooling/eslint.js').AngularEslintPlugins} */
function fakeAngularPlugins() {
  return {
    eslint: { configs: { recommended: { name: 'eslint/recommended' } } },
    tseslint: {
      configs: {
        strictTypeChecked: { name: 'ts/strict' },
        stylisticTypeChecked: { name: 'ts/stylistic' },
        disableTypeChecked: { name: 'ts/disable' },
      },
    },
    prettier: { name: 'prettier' },
    angular: {
      configs: {
        tsRecommended: { name: 'angular/ts' },
        templateRecommended: { name: 'angular/template' },
        templateAccessibility: { name: 'angular/a11y' },
      },
      processInlineTemplates: 'processInlineTemplates',
    },
    defineConfig: (...configs) => configs,
    globalIgnores: (ignores) => ({ name: 'global-ignores', ignores }),
  };
}

test('discovers the real workspace apps and packages', () => {
  assert.deepEqual(listAppNames(), ['gallery', 'sg-tag', 'video-db', 'video-tool']);
  assert.deepEqual(listElectronAppNames(), ['sg-tag', 'video-db', 'video-tool']);
  assert.deepEqual(listWorkerAppNames(), ['sg-tag', 'video-db']);
  assert.deepEqual(listPackageNames(), ['electron-kit', 'ui']);
});

test('discovers a newly added fourth app and package without editing any list', (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'sg-workspace-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));

  writeTree(root, {
    'apps/gallery/package.json': JSON.stringify({
      name: 'gallery',
      devDependencies: { stylelint: '^18.0.0' },
      scripts: { typecheck: 'tsc', test: 'ng test' },
    }),
    'apps/audio-pad/package.json': JSON.stringify({
      name: 'audio-pad',
      devDependencies: { electron: '^40.0.0', stylelint: '^18.0.0' },
      scripts: { typecheck: 'tsc', test: 'vitest run' },
    }),
    'apps/audio-pad/src/worker/worker.ts': 'export {};\n',
    'apps/empty-dir/README.md': '# Not a package\n',
    'packages/audio/package.json': JSON.stringify({
      name: '@sg/audio',
      scripts: { typecheck: 'tsc', test: 'vitest run' },
    }),
    'packages/ui/package.json': JSON.stringify({
      name: '@sg/ui',
      devDependencies: { 'angular-eslint': '^22.0.0', stylelint: '^18.0.0' },
      scripts: { typecheck: 'tsc' },
    }),
  });

  assert.deepEqual(listAppNames(root), ['audio-pad', 'gallery']);
  assert.deepEqual(listElectronAppNames(root), ['audio-pad']);
  assert.deepEqual(listWorkerAppNames(root), ['audio-pad']);
  assert.deepEqual(listPackageNames(root), ['audio', 'ui']);

  const apps = listWorkspaceApps(root);
  assert.equal(apps[0]?.hasStylelint, true);
  assert.equal(apps[0]?.hasTest, true);
  assert.equal(apps[0]?.hasTypecheck, true);
  const packages = listWorkspacePackages(root);
  assert.equal(packages[0]?.hasAngular, false);
  assert.equal(packages[0]?.hasStylelint, false);
  assert.equal(packages[0]?.hasTest, true);
  assert.equal(packages[1]?.hasAngular, true);
  assert.equal(packages[1]?.hasStylelint, true);
  assert.equal(packages[1]?.hasTest, false);
});

test('computes CI scope for app inputs, single-app diffs, package diffs and unknown bases', () => {
  const allApps = ['gallery', 'sg-tag', 'video-db', 'video-tool'];
  const electronApps = ['sg-tag', 'video-db', 'video-tool'];

  assert.deepEqual(
    computeCiScope({ appInput: 'video-db', changedFiles: null, allApps, electronApps }),
    { apps: ['video-db'], kits: true },
  );

  assert.throws(
    () => computeCiScope({ appInput: 'gallery', changedFiles: null, allApps, electronApps }),
    /Unknown app "gallery"/,
  );

  assert.throws(
    () => computeCiScope({ appInput: 'missing', changedFiles: null, allApps, electronApps }),
    /Unknown app "missing"/,
  );

  assert.deepEqual(computeCiScope({ appInput: '', changedFiles: null, allApps, electronApps }), {
    apps: allApps,
    kits: true,
  });

  assert.deepEqual(
    computeCiScope({
      appInput: '',
      changedFiles: ['apps/sg-tag/src/main/window.ts', 'apps/sg-tag/README.md'],
      allApps,
      electronApps,
    }),
    { apps: ['sg-tag'], kits: false },
  );

  assert.deepEqual(
    computeCiScope({
      appInput: '',
      changedFiles: ['apps/video-tool/src/main/main.ts', 'apps/gallery/src/main.ts'],
      allApps,
      electronApps,
    }),
    { apps: ['gallery', 'video-tool'], kits: false },
  );

  assert.deepEqual(
    computeCiScope({
      appInput: '',
      changedFiles: ['packages/ui/src/tokens.css'],
      allApps,
      electronApps,
    }),
    { apps: allApps, kits: true },
  );

  assert.deepEqual(
    computeCiScope({
      appInput: '',
      changedFiles: ['apps/video-db/README.md', 'AGENTS.md'],
      allApps,
      electronApps,
    }),
    { apps: allApps, kits: true },
  );

  assert.deepEqual(computeCiScope({ appInput: '', changedFiles: [], allApps, electronApps }), {
    apps: [],
    kits: false,
  });
});

test('plans pre-commit steps across apps, packages and root files', () => {
  const workspace = {
    apps: listWorkspaceApps(),
    packages: listWorkspacePackages(),
  };

  const steps = planPreCommit(
    [
      'apps/sg-tag/src/renderer/app/app.ts',
      'apps/sg-tag/src/renderer/app/app.css',
      'apps/sg-tag/build/icon.png',
      'packages/ui/src/icon/icon.ts',
      'packages/ui/src/icon/icon.css',
      'packages/electron-kit/src/shared/log.ts',
      'scripts/tooling/workspace.js',
      'README.md',
    ],
    workspace,
  );

  assert.deepEqual(steps, [
    {
      label: 'sg-tag eslint',
      cwd: 'apps/sg-tag',
      tool: 'eslint',
      files: ['src/renderer/app/app.ts'],
    },
    {
      label: 'sg-tag stylelint',
      cwd: 'apps/sg-tag',
      tool: 'stylelint',
      files: ['src/renderer/app/app.css'],
    },
    {
      label: 'sg-tag prettier',
      cwd: 'apps/sg-tag',
      tool: 'prettier',
      files: ['src/renderer/app/app.ts', 'src/renderer/app/app.css'],
    },
    {
      label: 'electron-kit eslint',
      cwd: 'packages/electron-kit',
      tool: 'eslint',
      files: ['src/shared/log.ts'],
    },
    {
      label: 'ui eslint',
      cwd: 'packages/ui',
      tool: 'eslint',
      files: ['src/icon/icon.ts'],
    },
    {
      label: 'ui stylelint',
      cwd: 'packages/ui',
      tool: 'stylelint',
      files: ['src/icon/icon.css'],
    },
    {
      label: 'root eslint',
      cwd: '.',
      tool: 'eslint',
      files: ['scripts/tooling/workspace.js'],
    },
    {
      label: 'prettier',
      cwd: '.',
      tool: 'prettier',
      files: [
        'packages/ui/src/icon/icon.ts',
        'packages/ui/src/icon/icon.css',
        'packages/electron-kit/src/shared/log.ts',
        'scripts/tooling/workspace.js',
        'README.md',
      ],
    },
  ]);

  assert.deepEqual(planPreCommit(['apps/video-tool/build/icon.png'], workspace), []);
});

test('plans sequential pre-push steps scoped to touched apps, packages or root', () => {
  const workspace = {
    apps: listWorkspaceApps(),
    packages: listWorkspacePackages(),
  };

  assert.deepEqual(
    planPrePush(['apps/video-db/src/main/main.ts'], workspace).map((step) => step.label),
    ['root test', 'video-db typecheck', 'video-db test'],
  );

  assert.deepEqual(
    planPrePush(['packages/ui/src/tokens.css'], workspace).map((step) => step.label),
    [
      'root test',
      'ui typecheck',
      'gallery typecheck',
      'gallery test',
      'sg-tag typecheck',
      'sg-tag test',
      'video-db typecheck',
      'video-db test',
      'video-tool typecheck',
      'video-tool test',
    ],
  );

  assert.deepEqual(
    planPrePush(['packages/electron-kit/src/shared/rpc.ts'], workspace).map((step) => step.label),
    [
      'root test',
      'electron-kit typecheck',
      'electron-kit test',
      'gallery typecheck',
      'gallery test',
      'sg-tag typecheck',
      'sg-tag test',
      'video-db typecheck',
      'video-db test',
      'video-tool typecheck',
      'video-tool test',
    ],
  );

  assert.deepEqual(
    planPrePush(['lefthook.yml'], workspace).map((step) => step.label),
    [
      'root lint',
      'root typecheck',
      'root test',
      'electron-kit typecheck',
      'electron-kit test',
      'ui typecheck',
      'gallery typecheck',
      'gallery test',
      'sg-tag typecheck',
      'sg-tag test',
      'video-db typecheck',
      'video-db test',
      'video-tool typecheck',
      'video-tool test',
    ],
  );

  assert.deepEqual(
    planPrePush([], workspace).map((step) => step.label),
    ['root test'],
  );
});

test('resolves pnpm in exact PATH order across Windows and POSIX', () => {
  const winExisting = new Set(['C:\\Tools\\pnpm\\bin\\pnpm.cmd', 'C:\\Legacy\\pnpm\\pnpm.exe']);
  assert.deepEqual(
    resolvePnpmOnPath('win32', 'relative\\bin;C:\\Tools\\pnpm\\bin;C:\\Legacy\\pnpm', (p) =>
      winExisting.has(p),
    ),
    { command: 'C:\\Tools\\pnpm\\bin\\pnpm.cmd', kind: 'cmd' },
  );

  const posixExisting = new Set(['/usr/local/bin/pnpm']);
  assert.deepEqual(
    resolvePnpmOnPath('linux', './local:/usr/local/bin:/usr/bin', (p) => posixExisting.has(p)),
    { command: '/usr/local/bin/pnpm', kind: 'exe' },
  );
});

test('builds Stylelint configs for apps, gallery and @sg/ui', () => {
  const kitClasses = extractKitClasses(path.join(REPO_ROOT, 'packages/ui/src/base.css'));
  assert.ok(kitClasses.includes('button'));
  assert.ok(kitClasses.includes('input'));

  const appConfig = createAppStylelintConfig(path.join(REPO_ROOT, 'apps/sg-tag'));
  assert.deepEqual(appConfig.referenceFiles, [
    '../../packages/ui/src/tokens.css',
    'src/renderer/styles.css',
  ]);
  assert.equal(appConfig.overrides?.length, 1);
  assert.deepEqual(appConfig.overrides?.[0]?.files, ['src/renderer/styles.css']);

  const galleryConfig = createAppStylelintConfig(path.join(REPO_ROOT, 'apps/gallery'), {
    appSheet: 'src/styles.css',
    allowTokenDefinitions: false,
  });
  assert.deepEqual(galleryConfig.referenceFiles, [
    '../../packages/ui/src/tokens.css',
    'src/styles.css',
  ]);
  assert.equal(galleryConfig.overrides, undefined);

  const uiConfig = createUiKitStylelintConfig();
  assert.deepEqual(uiConfig.referenceFiles, ['src/tokens.css']);
  assert.deepEqual(uiConfig.overrides[0]?.files, ['src/tokens.css']);
});

test('builds ESLint configs with per-app worker, allowlist and kit layer blocks', () => {
  const plugins = fakeAngularPlugins();

  const videoToolBlocks = /** @type {{ name?: string }[]} */ (
    createElectronAppEslintConfig({
      name: 'video-tool',
      dirname: path.join(REPO_ROOT, 'apps/video-tool'),
      hasWorker: false,
      plugins,
    })
  );
  assert.deepEqual(
    videoToolBlocks.map((block) => block.name),
    [
      'global-ignores',
      'video-tool/typescript',
      'video-tool/javascript',
      'video-tool/renderer',
      'video-tool/renderer-templates',
      'video-tool/shared',
      'video-tool/main',
      'video-tool/preload',
      'video-tool/scripts',
      'video-tool/tests',
    ],
  );

  const videoDbBlocks = /** @type {{ name?: string }[]} */ (
    createElectronAppEslintConfig({
      name: 'video-db',
      dirname: path.join(REPO_ROOT, 'apps/video-db'),
      hasWorker: true,
      workerEntryElectron: true,
      kitOnlyAllowlist: [
        { files: ['src/renderer/app/list.ts'], imports: ['@angular/cdk/scrolling'] },
      ],
      plugins,
    })
  );
  assert.deepEqual(
    videoDbBlocks.map((block) => block.name),
    [
      'global-ignores',
      'video-db/typescript',
      'video-db/javascript',
      'video-db/renderer',
      'video-db/kit-only-allowlist',
      'video-db/renderer-templates',
      'video-db/shared',
      'video-db/main',
      'video-db/worker',
      'video-db/worker-entry',
      'video-db/preload',
      'video-db/scripts',
      'video-db/tests',
    ],
  );

  const galleryBlocks = /** @type {{ name?: string }[]} */ (
    createGalleryEslintConfig({ dirname: path.join(REPO_ROOT, 'apps/gallery'), plugins })
  );
  assert.deepEqual(
    galleryBlocks.map((block) => block.name),
    [
      'global-ignores',
      'gallery/typescript',
      'gallery/javascript',
      'gallery/source',
      'gallery/templates',
      'gallery/tests',
    ],
  );

  const uiBlocks = /** @type {{ name?: string }[]} */ (
    createUiKitEslintConfig({ dirname: path.join(REPO_ROOT, 'packages/ui'), plugins })
  );
  assert.deepEqual(
    uiBlocks.map((block) => block.name),
    ['global-ignores', 'ui/typescript', 'ui/javascript', 'ui/source', 'ui/templates', 'ui/tests'],
  );

  const electronKitBlocks = /** @type {{ name?: string }[]} */ (
    createElectronKitEslintConfig({
      dirname: path.join(REPO_ROOT, 'packages/electron-kit'),
      plugins,
    })
  );
  assert.deepEqual(
    electronKitBlocks.map((block) => block.name),
    [
      'global-ignores',
      'electron-kit/typescript',
      'electron-kit/javascript',
      'electron-kit/shared',
      'electron-kit/preload',
      'electron-kit/node',
      'electron-kit/main',
      'electron-kit/logger',
      'electron-kit/tests',
    ],
  );
});
