// @ts-check
// Launches a packaged Electron app against a temporary profile to verify:
// - unused Electron locales were trimmed to English only,
// - Electron fuses reject ELECTRON_RUN_AS_NODE and NODE_OPTIONS,
// - the main process, app:// protocol, preload bridge, Angular renderer, and worker native addons
//   boot cleanly and exit with status 0.
// Usage: node .github/scripts/smoke-test.js <sg-tag|video-db|video-tool> <packaged-executable>
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { clearTimeout, setTimeout } from 'node:timers';
import { fileURLToPath } from 'node:url';

const SMOKE_REPORT_FILE = 'smoke-report.json';
const RUN_AS_NODE_EXIT_CODE = 42;
const DEFAULT_TIMEOUT_MS = 60_000;

/** @typedef {'sg-tag' | 'video-db' | 'video-tool'} AppName */

/**
 * @typedef {{
 *   readonly envPrefix: string;
 *   readonly bridge: string;
 * }} AppSmokeConfig
 */

/** @type {Readonly<Record<AppName, AppSmokeConfig>>} */
const APPS = {
  'sg-tag': { envPrefix: 'SG_TAG_', bridge: 'sgTag' },
  'video-db': { envPrefix: 'VIDEO_DB_', bridge: 'videoDb' },
  'video-tool': { envPrefix: 'VIDEO_TOOL_', bridge: 'videoTool' },
};

/**
 * @param {string} app
 * @returns {AppSmokeConfig}
 */
export function appSmokeConfig(app) {
  if (!Object.hasOwn(APPS, app)) {
    throw new Error(`Unknown app for smoke test: ${app}`);
  }
  return APPS[/** @type {AppName} */ (app)];
}

/**
 * Builds the environment for launching the packaged executable in smoke-test mode, including
 * hostile `ELECTRON_RUN_AS_NODE` and `NODE_OPTIONS` values that the binary's fuses must ignore.
 * @param {NodeJS.ProcessEnv} baseEnv
 * @param {string} app
 * @param {string} userDataDir
 * @returns {NodeJS.ProcessEnv}
 */
export function buildSmokeEnv(baseEnv, app, userDataDir) {
  const { envPrefix } = appSmokeConfig(app);
  /** @type {NodeJS.ProcessEnv} */
  const env = {};
  for (const [key, value] of Object.entries(baseEnv)) {
    if (
      value === undefined ||
      key.startsWith(envPrefix) ||
      key.startsWith('ELECTRON_') ||
      key === 'NODE_OPTIONS'
    ) {
      continue;
    }
    env[key] = value;
  }
  env[`${envPrefix}USER_DATA`] = userDataDir;
  env[`${envPrefix}SMOKE_TEST`] = '1';
  env['ELECTRON_RUN_AS_NODE'] = '1';
  env['NODE_OPTIONS'] = '--sg-smoke-invalid-node-option';
  return env;
}

/**
 * Verifies that unused Chromium/Electron locales were trimmed from the packaged app directory.
 * @param {string} executablePath
 * @param {NodeJS.Platform} platform
 */
export function verifyTrimmedLocales(executablePath, platform) {
  const resolved = path.resolve(executablePath);
  if (platform === 'darwin') {
    const marker = '.app';
    const appIndex = resolved.indexOf(marker);
    if (appIndex === -1) {
      throw new Error(`Expected macOS executable inside a .app bundle: ${resolved}`);
    }
    const appBundle = resolved.slice(0, appIndex + marker.length);
    const dirs = [
      path.join(appBundle, 'Contents', 'Resources'),
      path.join(appBundle, 'Contents', 'Frameworks', 'Electron Framework.framework', 'Resources'),
    ];
    for (const dir of dirs) {
      if (!existsSync(dir)) {
        throw new Error(`Missing macOS resources directory: ${dir}`);
      }
      const lproj = readdirSync(dir)
        .filter((entry) => entry.endsWith('.lproj'))
        .sort();
      const allowed = new Set(['en.lproj', 'en_US.lproj', 'en-US.lproj']);
      if (lproj.length === 0 || lproj.some((entry) => !allowed.has(entry))) {
        throw new Error(
          `Expected only English (.lproj) locales in ${dir}, found: ${lproj.join(', ') || '(none)'}`,
        );
      }
    }
    return;
  }

  const localesDir = path.join(path.dirname(resolved), 'locales');
  if (!existsSync(localesDir)) {
    throw new Error(`Missing Electron locales directory: ${localesDir}`);
  }
  const paks = readdirSync(localesDir)
    .filter((entry) => entry.endsWith('.pak'))
    .sort();
  if (paks.length !== 1 || paks[0] !== 'en-US.pak') {
    throw new Error(
      `Expected only en-US.pak in ${localesDir}, found: ${paks.join(', ') || '(none)'}`,
    );
  }
}

/**
 * Validates the JSON report written by `runBootSmokeTest` inside the packaged app.
 * @param {string} app
 * @param {unknown} raw
 * @returns {{
 *   readonly app: string;
 *   readonly version: string;
 *   readonly electron: string;
 *   readonly node: string;
 *   readonly details: Readonly<Record<string, unknown>>;
 * }}
 */
export function validateSmokeReport(app, raw) {
  const { bridge } = appSmokeConfig(app);
  if (typeof raw !== 'object' || raw === null) {
    throw new Error('Smoke report is not a JSON object.');
  }
  const report = /** @type {Record<string, unknown>} */ (raw);
  if (report['ok'] !== true) {
    const reason = typeof report['error'] === 'string' ? report['error'] : 'unknown failure';
    throw new Error(`Packaged app smoke test reported failure: ${reason}`);
  }
  if (report['origin'] !== 'app://bundle') {
    throw new Error(`Unexpected smoke origin: ${String(report['origin'])}`);
  }
  if (report['bridge'] !== bridge) {
    throw new Error(`Unexpected smoke bridge: ${String(report['bridge'])} (expected ${bridge})`);
  }
  if (report['rendered'] !== true) {
    throw new Error('Smoke report indicates the renderer did not mount.');
  }
  const details =
    typeof report['details'] === 'object' && report['details'] !== null
      ? /** @type {Record<string, unknown>} */ (report['details'])
      : {};

  if (app === 'sg-tag') {
    if (typeof details['sqliteVersion'] !== 'string' || details['sqliteVersion'] === '') {
      throw new Error('SG Tag smoke report is missing sqliteVersion.');
    }
    if (typeof details['sharpBytes'] !== 'number' || details['sharpBytes'] <= 0) {
      throw new Error('SG Tag smoke report is missing valid sharpBytes.');
    }
    if (details['watched'] !== true) {
      throw new Error('SG Tag smoke report did not confirm @parcel/watcher.');
    }
  } else if (app === 'video-db') {
    if (typeof details['sqliteVersion'] !== 'string' || details['sqliteVersion'] === '') {
      throw new Error('VideoDB smoke report is missing sqliteVersion.');
    }
  } else if (app === 'video-tool') {
    if (details['settingsLoaded'] !== true) {
      throw new Error('Video Tool smoke report did not confirm settingsLoaded.');
    }
  }

  return {
    app: typeof report['app'] === 'string' ? report['app'] : app,
    version: typeof report['version'] === 'string' ? report['version'] : '?',
    electron: typeof report['electron'] === 'string' ? report['electron'] : '?',
    node: typeof report['node'] === 'string' ? report['node'] : '?',
    details,
  };
}

/**
 * @param {string} executable
 * @param {readonly string[]} args
 * @param {NodeJS.ProcessEnv} env
 * @param {number} timeoutMs
 * @returns {Promise<{ readonly code: number | null; readonly signal: NodeJS.Signals | null; readonly stdout: string; readonly stderr: string; readonly timedOut: boolean }>}
 */
function runExecutable(executable, args, env, timeoutMs) {
  return new Promise((resolve, reject) => {
    const child = spawn(executable, args, {
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
    let stdout = '';
    let stderr = '';
    let timedOut = false;

    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (chunk) => {
      stdout += String(chunk);
    });
    child.stderr.on('data', (chunk) => {
      stderr += String(chunk);
    });

    const timer = setTimeout(() => {
      timedOut = true;
      child.kill();
    }, timeoutMs);

    child.on('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on('close', (code, signal) => {
      clearTimeout(timer);
      resolve({ code, signal, stdout, stderr, timedOut });
    });
  });
}

async function main() {
  const [app, executable] = process.argv.slice(2);
  if (!app || !executable) {
    throw new Error('Usage: smoke-test.js <sg-tag|video-db|video-tool> <packaged-executable>');
  }
  appSmokeConfig(app);
  const resolvedExecutable = path.resolve(executable);
  if (!existsSync(resolvedExecutable)) {
    throw new Error(`Packaged executable not found: ${resolvedExecutable}`);
  }

  verifyTrimmedLocales(resolvedExecutable, process.platform);

  const tmpRoot = mkdtempSync(path.join(os.tmpdir(), `sg-smoke-${app}-`));
  const userDataDir = path.join(tmpRoot, 'user-data');
  const probeScript = path.join(tmpRoot, 'run-as-node-probe.cjs');
  writeFileSync(
    probeScript,
    `console.error('ELECTRON_RUN_AS_NODE fuse is enabled'); process.exit(${RUN_AS_NODE_EXIT_CODE});\n`,
  );

  try {
    const args = [
      probeScript,
      ...(process.platform === 'linux' ? ['--no-sandbox', '--disable-gpu'] : []),
    ];
    const result = await runExecutable(
      resolvedExecutable,
      args,
      buildSmokeEnv(process.env, app, userDataDir),
      DEFAULT_TIMEOUT_MS,
    );

    const reportPath = path.join(userDataDir, SMOKE_REPORT_FILE);
    /** @type {unknown} */
    let parsedReport = null;
    if (existsSync(reportPath)) {
      parsedReport = JSON.parse(readFileSync(reportPath, 'utf8'));
    }

    if (result.code === RUN_AS_NODE_EXIT_CODE) {
      throw new Error(
        `ELECTRON_RUN_AS_NODE fuse is still enabled: ${resolvedExecutable} executed ${probeScript}`,
      );
    }
    if (result.timedOut) {
      throw new Error(
        `Timed out after ${DEFAULT_TIMEOUT_MS} ms waiting for ${resolvedExecutable} to exit.\nstderr:\n${result.stderr}`,
      );
    }
    if (result.code !== 0) {
      const reportDetail =
        parsedReport === null
          ? ''
          : `\nsmoke-report.json:\n${JSON.stringify(parsedReport, null, 2)}`;
      throw new Error(
        `${resolvedExecutable} exited with code ${String(result.code)} (signal ${String(result.signal)}).${reportDetail}\nstdout:\n${result.stdout}\nstderr:\n${result.stderr}`,
      );
    }
    if (parsedReport === null) {
      throw new Error(
        `Packaged app exited 0 without writing ${reportPath}.\nstdout:\n${result.stdout}\nstderr:\n${result.stderr}`,
      );
    }

    const summary = validateSmokeReport(app, parsedReport);
    console.log(
      `[smoke] ${summary.app} ${summary.version} (Electron ${summary.electron}, Node ${summary.node}): ok (${JSON.stringify(summary.details)})`,
    );
  } finally {
    rmSync(tmpRoot, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}
