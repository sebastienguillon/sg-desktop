// @ts-check
// Discovers apps and shared packages from apps/*/package.json and packages/*/package.json so CI,
// git hooks, commitlint and repository tests never maintain hardcoded app lists.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

/**
 * @typedef {{
 *   readonly name?: string;
 *   readonly scripts?: Readonly<Record<string, string>>;
 *   readonly dependencies?: Readonly<Record<string, string>>;
 *   readonly devDependencies?: Readonly<Record<string, string>>;
 * }} PackageManifest
 */

/**
 * @typedef {{
 *   readonly dir: string;
 *   readonly name: string;
 *   readonly path: string;
 *   readonly isElectron: boolean;
 *   readonly hasWorker: boolean;
 *   readonly hasStylelint: boolean;
 *   readonly hasTest: boolean;
 *   readonly hasTypecheck: boolean;
 * }} WorkspaceApp
 */

/**
 * @typedef {{
 *   readonly dir: string;
 *   readonly name: string;
 *   readonly path: string;
 *   readonly hasAngular: boolean;
 *   readonly hasStylelint: boolean;
 *   readonly hasTest: boolean;
 *   readonly hasTypecheck: boolean;
 * }} WorkspacePackage
 */

/**
 * @param {string} filePath
 * @returns {PackageManifest}
 */
function readManifest(filePath) {
  return /** @type {PackageManifest} */ (JSON.parse(readFileSync(filePath, 'utf8')));
}

/**
 * Lists sorted subdirectory names under `parent` that contain a `package.json`.
 * @param {string} parent
 * @returns {string[]}
 */
function listManifestDirs(parent) {
  if (!existsSync(parent)) {
    return [];
  }
  return readdirSync(parent, { withFileTypes: true })
    .filter(
      (entry) => entry.isDirectory() && existsSync(path.join(parent, entry.name, 'package.json')),
    )
    .map((entry) => entry.name)
    .sort((a, b) => a.localeCompare(b));
}

/**
 * Every app under `apps/*` with a `package.json`, sorted by folder name.
 * @param {string} [root]
 * @returns {WorkspaceApp[]}
 */
export function listWorkspaceApps(root = REPO_ROOT) {
  const appsRoot = path.join(root, 'apps');
  return listManifestDirs(appsRoot).map((dir) => {
    const appPath = path.join(appsRoot, dir);
    const manifest = readManifest(path.join(appPath, 'package.json'));
    const devDeps = manifest.devDependencies ?? {};
    const scripts = manifest.scripts ?? {};
    return {
      dir,
      name: manifest.name ?? dir,
      path: appPath,
      isElectron: Object.hasOwn(devDeps, 'electron'),
      hasWorker: existsSync(path.join(appPath, 'src', 'worker')),
      hasStylelint: Object.hasOwn(devDeps, 'stylelint'),
      hasTest: typeof scripts['test'] === 'string',
      hasTypecheck: typeof scripts['typecheck'] === 'string',
    };
  });
}

/**
 * Every shared package under `packages/*` with a `package.json`, sorted by folder name.
 * @param {string} [root]
 * @returns {WorkspacePackage[]}
 */
export function listWorkspacePackages(root = REPO_ROOT) {
  const packagesRoot = path.join(root, 'packages');
  return listManifestDirs(packagesRoot).map((dir) => {
    const pkgPath = path.join(packagesRoot, dir);
    const manifest = readManifest(path.join(pkgPath, 'package.json'));
    const devDeps = manifest.devDependencies ?? {};
    const scripts = manifest.scripts ?? {};
    return {
      dir,
      name: manifest.name ?? dir,
      path: pkgPath,
      hasAngular: Object.hasOwn(devDeps, 'angular-eslint'),
      hasStylelint: Object.hasOwn(devDeps, 'stylelint'),
      hasTest: typeof scripts['test'] === 'string',
      hasTypecheck: typeof scripts['typecheck'] === 'string',
    };
  });
}

/**
 * Directory names of all apps under `apps/*` (including browser-only apps such as `gallery`).
 * @param {string} [root]
 * @returns {string[]}
 */
export function listAppNames(root = REPO_ROOT) {
  return listWorkspaceApps(root).map((app) => app.dir);
}

/**
 * Directory names of Electron desktop apps under `apps/*`.
 * @param {string} [root]
 * @returns {string[]}
 */
export function listElectronAppNames(root = REPO_ROOT) {
  return listWorkspaceApps(root)
    .filter((app) => app.isElectron)
    .map((app) => app.dir);
}

/**
 * Directory names of Electron apps with a utility-process worker (`src/worker`).
 * @param {string} [root]
 * @returns {string[]}
 */
export function listWorkerAppNames(root = REPO_ROOT) {
  return listWorkspaceApps(root)
    .filter((app) => app.isElectron && app.hasWorker)
    .map((app) => app.dir);
}

/**
 * Directory names of shared packages under `packages/*`.
 * @param {string} [root]
 * @returns {string[]}
 */
export function listPackageNames(root = REPO_ROOT) {
  return listWorkspacePackages(root).map((pkg) => pkg.dir);
}
