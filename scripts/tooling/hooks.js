// @ts-check
// Dynamic pre-commit and pre-push planners and runners for lefthook. Discovers apps and packages
// from apps/*/package.json and packages/*/package.json so lefthook.yml never duplicates per-app
// jobs or quadratic negative exclude lists.
import { spawnSync } from 'node:child_process';
import { accessSync, constants, existsSync, readFileSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { listWorkspaceApps, listWorkspacePackages, REPO_ROOT } from './workspace.js';

const ESLINT_RE = /\.(?:ts|js|cjs|mjs|html)$/i;
const ESLINT_NO_HTML_RE = /\.(?:ts|js|cjs|mjs)$/i;
const STYLELINT_RE = /\.css$/i;
const PRETTIER_RE = /\.(?:ts|js|cjs|mjs|html|css|json|md|yml|yaml)$/i;

/**
 * @typedef {{
 *   readonly label: string;
 *   readonly cwd: string;
 *   readonly tool: 'eslint' | 'stylelint' | 'prettier';
 *   readonly files: readonly string[];
 * }} PreCommitStep
 */

/**
 * @typedef {{
 *   readonly label: string;
 *   readonly args: readonly string[];
 * }} PrePushStep
 */

/**
 * Normalizes a repo-relative file path to forward slashes without leading `./`.
 * @param {string} file
 * @returns {string}
 */
function normalizeRepoPath(file) {
  return file.replaceAll('\\', '/').replace(/^\.\//, '').trim();
}

/**
 * Computes the ordered pre-commit steps for `stagedFiles` across the discovered workspace.
 * @param {readonly string[]} stagedFiles Repo-relative file paths.
 * @param {{
 *   readonly apps: readonly import('./workspace.js').WorkspaceApp[];
 *   readonly packages: readonly import('./workspace.js').WorkspacePackage[];
 * }} workspace
 * @returns {PreCommitStep[]}
 */
export function planPreCommit(stagedFiles, { apps, packages }) {
  /** @type {Map<string, string[]>} */
  const appFiles = new Map(apps.map((app) => [app.dir, []]));
  /** @type {Map<string, string[]>} */
  const pkgFiles = new Map(packages.map((pkg) => [pkg.dir, []]));
  /** @type {string[]} */
  const rootFiles = [];
  /** @type {string[]} */
  const rootAndPkgFiles = [];

  for (const raw of stagedFiles) {
    const file = normalizeRepoPath(raw);
    if (file === '') {
      continue;
    }
    const appMatch = /^apps\/([^/]+)\/(.+)$/.exec(file);
    if (appMatch?.[1] !== undefined && appMatch[2] !== undefined && appFiles.has(appMatch[1])) {
      appFiles.get(appMatch[1])?.push(appMatch[2]);
      continue;
    }
    const pkgMatch = /^packages\/([^/]+)\/(.+)$/.exec(file);
    if (pkgMatch?.[1] !== undefined && pkgMatch[2] !== undefined && pkgFiles.has(pkgMatch[1])) {
      pkgFiles.get(pkgMatch[1])?.push(pkgMatch[2]);
      rootAndPkgFiles.push(file);
      continue;
    }
    rootFiles.push(file);
    rootAndPkgFiles.push(file);
  }

  /** @type {PreCommitStep[]} */
  const steps = [];

  for (const app of apps) {
    const files = appFiles.get(app.dir) ?? [];
    if (files.length === 0) {
      continue;
    }
    const cwd = `apps/${app.dir}`;
    const eslintFiles = files.filter((file) => ESLINT_RE.test(file));
    if (eslintFiles.length > 0) {
      steps.push({ label: `${app.dir} eslint`, cwd, tool: 'eslint', files: eslintFiles });
    }
    if (app.hasStylelint) {
      const cssFiles = files.filter((file) => STYLELINT_RE.test(file));
      if (cssFiles.length > 0) {
        steps.push({ label: `${app.dir} stylelint`, cwd, tool: 'stylelint', files: cssFiles });
      }
    }
    const prettierFiles = files.filter((file) => PRETTIER_RE.test(file));
    if (prettierFiles.length > 0) {
      steps.push({ label: `${app.dir} prettier`, cwd, tool: 'prettier', files: prettierFiles });
    }
  }

  for (const pkg of packages) {
    const files = pkgFiles.get(pkg.dir) ?? [];
    if (files.length === 0) {
      continue;
    }
    const cwd = `packages/${pkg.dir}`;
    const eslintPattern = pkg.hasAngular ? ESLINT_RE : ESLINT_NO_HTML_RE;
    const eslintFiles = files.filter((file) => eslintPattern.test(file));
    if (eslintFiles.length > 0) {
      steps.push({ label: `${pkg.dir} eslint`, cwd, tool: 'eslint', files: eslintFiles });
    }
    if (pkg.hasStylelint) {
      const cssFiles = files.filter((file) => STYLELINT_RE.test(file));
      if (cssFiles.length > 0) {
        steps.push({ label: `${pkg.dir} stylelint`, cwd, tool: 'stylelint', files: cssFiles });
      }
    }
  }

  const rootEslintFiles = rootFiles.filter((file) => ESLINT_NO_HTML_RE.test(file));
  if (rootEslintFiles.length > 0) {
    steps.push({ label: 'root eslint', cwd: '.', tool: 'eslint', files: rootEslintFiles });
  }

  const rootPrettierFiles = rootAndPkgFiles.filter((file) => PRETTIER_RE.test(file));
  if (rootPrettierFiles.length > 0) {
    steps.push({ label: 'prettier', cwd: '.', tool: 'prettier', files: rootPrettierFiles });
  }

  return steps;
}

/**
 * Computes the ordered, sequential pre-push steps for `pushFiles`.
 * - Any file outside `apps/` and `packages/` triggers root lint/typecheck/test plus all packages
 *   and all apps.
 * - Any file under `packages/<pkg>/` triggers root test, that package's typecheck/test, and every
 *   app's typecheck/test (the gallery tests `@sg/ui`, and apps compile kit source).
 * - Files solely under `apps/<app>/` trigger root test and only those apps' typecheck/test.
 * @param {readonly string[]} pushFiles Repo-relative file paths.
 * @param {{
 *   readonly apps: readonly import('./workspace.js').WorkspaceApp[];
 *   readonly packages: readonly import('./workspace.js').WorkspacePackage[];
 * }} workspace
 * @returns {PrePushStep[]}
 */
export function planPrePush(pushFiles, { apps, packages }) {
  const appDirs = new Set(apps.map((app) => app.dir));
  const pkgDirs = new Set(packages.map((pkg) => pkg.dir));
  const touchedApps = new Set();
  const touchedPackages = new Set();
  let rootTouched = false;

  for (const raw of pushFiles) {
    const file = normalizeRepoPath(raw);
    if (file === '') {
      continue;
    }
    const appMatch = /^apps\/([^/]+)\//.exec(file);
    if (appMatch?.[1] !== undefined && appDirs.has(appMatch[1])) {
      touchedApps.add(appMatch[1]);
      continue;
    }
    const pkgMatch = /^packages\/([^/]+)\//.exec(file);
    if (pkgMatch?.[1] !== undefined && pkgDirs.has(pkgMatch[1])) {
      touchedPackages.add(pkgMatch[1]);
      for (const app of apps) {
        touchedApps.add(app.dir);
      }
      continue;
    }
    rootTouched = true;
    for (const pkg of packages) {
      touchedPackages.add(pkg.dir);
    }
    for (const app of apps) {
      touchedApps.add(app.dir);
    }
  }

  /** @type {PrePushStep[]} */
  const steps = [];
  if (rootTouched) {
    steps.push({ label: 'root lint', args: ['lint'] });
    steps.push({ label: 'root typecheck', args: ['typecheck'] });
  }
  steps.push({ label: 'root test', args: ['test'] });

  for (const pkg of packages) {
    if (!touchedPackages.has(pkg.dir)) {
      continue;
    }
    if (pkg.hasTypecheck) {
      steps.push({
        label: `${pkg.dir} typecheck`,
        args: ['--dir', `packages/${pkg.dir}`, 'typecheck'],
      });
    }
    if (pkg.hasTest) {
      steps.push({ label: `${pkg.dir} test`, args: ['--dir', `packages/${pkg.dir}`, 'test'] });
    }
  }

  for (const app of apps) {
    if (!touchedApps.has(app.dir)) {
      continue;
    }
    if (app.hasTypecheck) {
      steps.push({
        label: `${app.dir} typecheck`,
        args: ['--dir', `apps/${app.dir}`, 'typecheck'],
      });
    }
    if (app.hasTest) {
      steps.push({ label: `${app.dir} test`, args: ['--dir', `apps/${app.dir}`, 'test'] });
    }
  }

  return steps;
}

/**
 * Resolves a Node CLI tool entry script from `cwd`'s own `node_modules` so we invoke it directly
 * with `process.execPath` (no `pnpm exec` overhead, no implicit install, no Windows `.cmd` shim).
 * @param {'eslint' | 'stylelint' | 'prettier'} tool
 * @param {string} cwd
 * @returns {string}
 */
function resolveToolBin(tool, cwd) {
  const requireFromDir = createRequire(path.join(cwd, 'package.json'));
  const pkgPath = requireFromDir.resolve(`${tool}/package.json`);
  const pkg = /** @type {{ readonly bin?: string | Readonly<Record<string, string>> }} */ (
    JSON.parse(readFileSync(pkgPath, 'utf8'))
  );
  const relBin = typeof pkg.bin === 'string' ? pkg.bin : pkg.bin?.[tool];
  if (typeof relBin !== 'string' || relBin === '') {
    throw new Error(`Cannot locate "${tool}" binary from ${pkgPath}.`);
  }
  return path.resolve(path.dirname(pkgPath), relBin);
}

/**
 * Executes pre-commit steps for `stagedFiles`. Exits non-zero on the first failure.
 * @param {readonly string[]} stagedFiles
 * @param {string} [root]
 */
export function runPreCommit(stagedFiles, root = REPO_ROOT) {
  const existing = stagedFiles.filter((file) => existsSync(path.resolve(root, file)));
  const steps = planPreCommit(existing, {
    apps: listWorkspaceApps(root),
    packages: listWorkspacePackages(root),
  });

  for (const step of steps) {
    const cwd = path.resolve(root, step.cwd);
    const bin = resolveToolBin(step.tool, cwd);
    /** @type {string[]} */
    let args;
    switch (step.tool) {
      case 'eslint':
        args = ['--max-warnings', '0', '--fix', ...step.files];
        break;
      case 'stylelint':
        args = ['--max-warnings', '0', '--allow-empty-input', ...step.files];
        break;
      case 'prettier':
        args = ['--write', '--ignore-unknown', ...step.files];
        break;
    }
    process.stdout.write(`→ ${step.label}\n`);
    const result = spawnSync(process.execPath, [bin, ...args], { cwd, stdio: 'inherit' });
    if (result.error !== undefined) {
      throw result.error;
    }
    if (result.status !== 0) {
      process.exit(result.status ?? 1);
    }
  }
}

/**
 * Finds the first `pnpm` command on absolute `PATH` entries, respecting `PATH` order so a
 * `pnpm.cmd` shim earlier on `PATH` is not bypassed in favor of an older `pnpm.exe` later on
 * `PATH`.
 * @param {NodeJS.Platform} [platform]
 * @param {string} [pathEnv]
 * @param {(candidate: string) => boolean} [isExecutableFile]
 * @returns {{ readonly command: string; readonly kind: 'exe' | 'cmd' } | null}
 */
export function resolvePnpmOnPath(
  platform = process.platform,
  pathEnv = process.env['PATH'] ?? '',
  isExecutableFile = defaultIsExecutableFile,
) {
  const candidates = platform === 'win32' ? ['pnpm.exe', 'pnpm.cmd'] : ['pnpm'];
  const delimiter = platform === 'win32' ? ';' : ':';
  const isAbsolutePath = platform === 'win32' ? path.win32.isAbsolute : path.posix.isAbsolute;
  const joinPath = platform === 'win32' ? path.win32.join : path.posix.join;

  const entries = pathEnv
    .split(delimiter)
    .map((dir) => dir.trim().replace(/^"(.*)"$/, '$1'))
    .filter((dir) => dir !== '' && isAbsolutePath(dir));

  for (const dir of entries) {
    for (const file of candidates) {
      const candidate = joinPath(dir, file);
      if (isExecutableFile(candidate)) {
        return { command: candidate, kind: file.endsWith('.cmd') ? 'cmd' : 'exe' };
      }
    }
  }
  return null;
}

/**
 * @param {string} candidate
 * @returns {boolean}
 */
function defaultIsExecutableFile(candidate) {
  try {
    accessSync(candidate, constants.X_OK);
    return statSync(candidate).isFile();
  } catch {
    return false;
  }
}

/**
 * Spawns `pnpm` with `args` in `root`, preserving `PATH` order across platforms.
 * @param {readonly string[]} args
 * @param {string} root
 */
function spawnPnpm(args, root) {
  const resolved = resolvePnpmOnPath();
  if (resolved !== null) {
    if (resolved.kind === 'cmd') {
      const comspec = process.env['ComSpec'] ?? 'cmd.exe';
      return spawnSync(comspec, ['/d', '/c', 'call', resolved.command, ...args], {
        cwd: root,
        stdio: 'inherit',
      });
    }
    return spawnSync(resolved.command, [...args], { cwd: root, stdio: 'inherit' });
  }
  const npmExecPath = process.env['npm_execpath'];
  if (npmExecPath !== undefined && /\.[cm]?js$/i.test(npmExecPath) && existsSync(npmExecPath)) {
    return spawnSync(process.execPath, [npmExecPath, ...args], { cwd: root, stdio: 'inherit' });
  }
  if (process.platform === 'win32') {
    const comspec = process.env['ComSpec'] ?? 'cmd.exe';
    return spawnSync(comspec, ['/d', '/c', 'call', 'pnpm.cmd', ...args], {
      cwd: root,
      stdio: 'inherit',
    });
  }
  return spawnSync('pnpm', [...args], { cwd: root, stdio: 'inherit' });
}

/**
 * Executes pre-push checks sequentially for `pushFiles`.
 * @param {readonly string[]} pushFiles
 * @param {string} [root]
 */
export function runPrePush(pushFiles, root = REPO_ROOT) {
  const steps = planPrePush(pushFiles, {
    apps: listWorkspaceApps(root),
    packages: listWorkspacePackages(root),
  });
  for (const step of steps) {
    process.stdout.write(`→ ${step.label}\n`);
    const result = spawnPnpm(step.args, root);
    if (result.error !== undefined) {
      throw result.error;
    }
    if (result.status !== 0) {
      process.exit(result.status ?? 1);
    }
  }
}
