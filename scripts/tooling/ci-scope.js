// @ts-check
// Computes CI scope (`apps` JSON array and `kits` boolean) dynamically from apps/*/package.json.
// Used by `.github/workflows/ci.yml` (`scope` job) and unit-tested by `tests/tooling.spec.js`.
import { execFileSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { listWorkspaceApps, REPO_ROOT } from './workspace.js';

/**
 * Pure CI scope selector.
 * @param {{
 *   readonly appInput: string;
 *   readonly changedFiles: readonly string[] | null;
 *   readonly allApps: readonly string[];
 *   readonly electronApps: readonly string[];
 * }} options
 * @returns {{ readonly apps: string[]; readonly kits: boolean }}
 */
export function computeCiScope({ appInput, changedFiles, allApps, electronApps }) {
  if (appInput !== '') {
    if (!electronApps.includes(appInput)) {
      throw new Error(`Unknown app "${appInput}". Expected one of: ${electronApps.join(', ')}.`);
    }
    return { apps: [appInput], kits: true };
  }

  if (changedFiles === null) {
    return { apps: [...allApps], kits: true };
  }

  const allSet = new Set(allApps);
  const selected = new Set();
  let kits = false;

  for (const raw of changedFiles) {
    const file = raw.replaceAll('\\', '/').trim();
    if (file === '') {
      continue;
    }
    const match = /^apps\/([^/]+)\//.exec(file);
    if (match?.[1] !== undefined && allSet.has(match[1])) {
      selected.add(match[1]);
    } else {
      for (const app of allApps) {
        selected.add(app);
      }
      kits = true;
    }
  }

  return {
    apps: allApps.filter((app) => selected.has(app)),
    kits,
  };
}

/**
 * Lists files changed between `base` and `HEAD`, or `null` if `base` is missing or unreachable
 * (for example, after a force push), signaling a full workspace check.
 * @param {string} base
 * @param {string} [cwd]
 * @returns {string[] | null}
 */
function changedFilesSince(base, cwd = REPO_ROOT) {
  if (base === '') {
    return null;
  }
  try {
    execFileSync('git', ['cat-file', '-e', `${base}^{commit}`], { cwd, stdio: 'ignore' });
    const output = execFileSync('git', ['diff', '--name-only', base, 'HEAD'], {
      cwd,
      encoding: 'utf8',
    });
    return output.split(/\r?\n/).filter((line) => line !== '');
  } catch {
    return null;
  }
}

function main() {
  const workspaceApps = listWorkspaceApps();
  for (const app of workspaceApps) {
    if (app.name !== app.dir) {
      throw new Error(`apps/${app.dir}/package.json name "${app.name}" must match folder name.`);
    }
  }
  const allApps = workspaceApps.map((app) => app.dir);
  const electronApps = workspaceApps.filter((app) => app.isElectron).map((app) => app.dir);

  const appInput = (process.env['APP'] ?? '').trim();
  const base = (process.env['BASE'] ?? '').trim();
  const changedFiles = appInput === '' ? changedFilesSince(base) : null;
  const { apps, kits } = computeCiScope({ appInput, changedFiles, allApps, electronApps });

  const lines = `apps=${JSON.stringify(apps)}\nkits=${String(kits)}\n`;
  const githubOutput = process.env['GITHUB_OUTPUT'];
  if (githubOutput !== undefined && githubOutput !== '') {
    appendFileSync(githubOutput, lines, 'utf8');
  }
  process.stdout.write(lines);
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    main();
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    process.stderr.write(`::error::${message}\n`);
    process.exit(1);
  }
}
