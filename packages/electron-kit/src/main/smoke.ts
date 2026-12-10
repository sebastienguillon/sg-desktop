import type { BrowserWindow } from 'electron';
import { app } from 'electron';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { errorMessage } from '../shared/errors';
import { createLogger } from '../shared/log';

const log = createLogger('smoke');

/** Chromium's `ERR_ABORTED`: normal when a navigation is canceled or replaced. */
const ERR_ABORTED = -3;
const DEFAULT_TIMEOUT_MS = 20_000;
const RENDER_WAIT_MS = 5_000;

/** Report file written inside the smoke test's dedicated `userData` directory. */
export const SMOKE_REPORT_FILE = 'smoke-report.json';

export interface SmokeReport {
  readonly ok: boolean;
  readonly app: string;
  readonly version: string;
  readonly electron: string;
  readonly node: string;
  readonly origin?: string;
  readonly bridge?: string;
  readonly rendered?: boolean;
  readonly details?: Readonly<Record<string, unknown>>;
  readonly error?: string;
}

export interface BootSmokeTestOptions {
  /** Human-readable product name recorded in the report. */
  readonly appName: string;
  /** Application version recorded in the report. */
  readonly version: string;
  /** Preload global name expected on `window` (e.g. `'sgTag'`, `'videoDb'`, `'videoTool'`). */
  readonly bridgeName: string;
  /** Expected renderer origin (e.g. `'app://bundle'`). */
  readonly expectedOrigin: string;
  /** Dedicated `userData` folder where `smoke-report.json` is written. */
  readonly reportDir: string;
  /** Optional app-specific check (e.g. worker SQLite and native addon self-check). */
  readonly check?: () => Promise<Readonly<Record<string, unknown>>>;
  /** Clean shutdown trigger on success; defaults to `() => app.quit()`. */
  readonly quit?: () => void;
  /** Immediate exit on failure; defaults to `(code) => app.exit(code)`. */
  readonly exit?: (code: number) => void;
  /** Maximum milliseconds to wait for boot, render, and checks; defaults to `20_000`. */
  readonly timeoutMs?: number;
}

interface RendererProbe {
  readonly origin: string;
  readonly hasBridge: boolean;
  readonly hasNodeGlobals: boolean;
  readonly rendered: boolean;
}

/**
 * Returns `true` only when the app's smoke-test variable is `'1'` and its `userData` override is
 * also set, so a smoke run never opens the owner's real profile.
 */
export function isSmokeTestEnabled(
  env: NodeJS.ProcessEnv,
  smokeVar: string,
  userDataVar: string,
): boolean {
  const smoke = env[smokeVar];
  const userData = env[userDataVar];
  return smoke === '1' && userData !== undefined && userData.trim() !== '';
}

/**
 * Verifies that `window` loads the packaged renderer cleanly with context isolation and preload
 * intact, runs any app-specific `check`, writes `smoke-report.json` under `reportDir`, and then
 * triggers clean shutdown (`quit`) or exits with code `1` on failure.
 */
export function runBootSmokeTest(
  window: BrowserWindow,
  {
    appName,
    version,
    bridgeName,
    expectedOrigin,
    reportDir,
    check,
    quit = () => {
      app.quit();
    },
    exit = (code) => {
      app.exit(code);
    },
    timeoutMs = DEFAULT_TIMEOUT_MS,
  }: BootSmokeTestOptions,
): void {
  let settled = false;
  const consoleErrors: string[] = [];

  const writeReport = (report: SmokeReport): void => {
    try {
      mkdirSync(reportDir, { recursive: true });
      writeFileSync(
        path.join(reportDir, SMOKE_REPORT_FILE),
        `${JSON.stringify(report, null, 2)}\n`,
      );
    } catch (error: unknown) {
      log.error('Cannot write smoke report:', error);
    }
  };

  const baseReport = (): Pick<SmokeReport, 'app' | 'version' | 'electron' | 'node'> => {
    const versions = process.versions as Readonly<Record<string, string | undefined>>;
    return {
      app: appName,
      version,
      electron: versions['electron'] ?? 'unknown',
      node: process.versions.node,
    };
  };

  const fail = (reason: unknown): void => {
    if (settled) {
      return;
    }
    settled = true;
    clearTimeout(timer);
    const message = errorMessage(reason);
    log.error(`Smoke test failed: ${message}`);
    writeReport({ ok: false, ...baseReport(), error: message });
    exit(1);
  };

  const timer = setTimeout(() => {
    fail(new Error(`Timed out after ${timeoutMs} ms waiting for boot smoke test.`));
  }, timeoutMs);
  timer.unref();

  window.webContents.on('console-message', (details) => {
    if (details.level === 'error') {
      consoleErrors.push(details.message);
    }
  });

  window.webContents.on(
    'did-fail-load',
    (_event, errorCode, errorDescription, validatedURL, isMainFrame) => {
      if (!isMainFrame || errorCode === ERR_ABORTED) {
        return;
      }
      fail(
        new Error(`Renderer failed to load ${validatedURL}: ${errorDescription} (${errorCode})`),
      );
    },
  );

  window.webContents.on('render-process-gone', (_event, details) => {
    if (details.reason === 'clean-exit') {
      return;
    }
    fail(new Error(`Renderer process gone: ${details.reason} (exit code ${details.exitCode})`));
  });

  const verify = async (): Promise<void> => {
    try {
      const probe = (await window.webContents.executeJavaScript(
        rendererProbeScript(bridgeName, RENDER_WAIT_MS),
      )) as RendererProbe;
      if (probe.origin !== expectedOrigin) {
        throw new Error(`Unexpected renderer origin: ${probe.origin} (expected ${expectedOrigin})`);
      }
      if (!probe.hasBridge) {
        throw new Error(`Preload bridge window.${bridgeName} is missing.`);
      }
      if (probe.hasNodeGlobals) {
        throw new Error('Node globals are exposed in the renderer.');
      }
      if (!probe.rendered) {
        throw new Error('Renderer root element did not mount.');
      }
      const details = check === undefined ? undefined : await check();
      if (consoleErrors.length > 0) {
        throw new Error(`Renderer logged console error: ${consoleErrors.join('; ')}`);
      }
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(timer);
      writeReport({
        ok: true,
        ...baseReport(),
        origin: probe.origin,
        bridge: bridgeName,
        rendered: probe.rendered,
        ...(details === undefined ? {} : { details }),
      });
      quit();
    } catch (error: unknown) {
      fail(error);
    }
  };

  if (
    typeof window.webContents.isLoadingMainFrame === 'function' &&
    typeof window.webContents.getURL === 'function' &&
    !window.webContents.isLoadingMainFrame() &&
    window.webContents.getURL() !== ''
  ) {
    void verify();
  } else {
    window.webContents.once('did-finish-load', () => {
      void verify();
    });
  }
}

function rendererProbeScript(bridgeName: string, maxWaitMs: number): string {
  const bridgeLiteral = JSON.stringify(bridgeName);
  return `(async () => {
    const deadline = Date.now() + ${maxWaitMs};
    const isMounted = () => {
      const root = document.querySelector('app-root');
      return document.readyState === 'complete' && root !== null && root.children.length > 0;
    };
    while (!isMounted() && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    const bridge = window[${bridgeLiteral}];
    return {
      origin: location.origin,
      hasBridge: typeof bridge === 'object' && bridge !== null,
      hasNodeGlobals: typeof window.require !== 'undefined' || typeof window.process !== 'undefined',
      rendered: isMounted(),
    };
  })()`;
}
