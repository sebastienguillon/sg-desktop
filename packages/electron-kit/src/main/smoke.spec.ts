import type { BrowserWindow } from 'electron';
import { EventEmitter } from 'node:events';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SmokeReport } from './smoke';
import { isSmokeTestEnabled, runBootSmokeTest, SMOKE_REPORT_FILE } from './smoke';

vi.mock('electron', () => ({
  app: { quit: vi.fn(), exit: vi.fn() },
}));

function fakeWindow(probe: unknown, options: { loaded?: boolean } = {}) {
  const executeJavaScript = vi.fn(() => Promise.resolve(probe));
  const webContents = Object.assign(new EventEmitter(), {
    executeJavaScript,
    isLoadingMainFrame: () => !(options.loaded ?? false),
    getURL: () => (options.loaded === true ? 'app://bundle/' : ''),
  });
  return {
    window: { webContents } as unknown as BrowserWindow,
    webContents,
    executeJavaScript,
  };
}

const flush = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

describe('isSmokeTestEnabled', () => {
  it('requires both the smoke variable set to 1 and a non-empty userData override', () => {
    expect(
      isSmokeTestEnabled(
        { APP_SMOKE_TEST: '1', APP_USER_DATA: '/tmp/profile' },
        'APP_SMOKE_TEST',
        'APP_USER_DATA',
      ),
    ).toBe(true);
    expect(isSmokeTestEnabled({ APP_SMOKE_TEST: '1' }, 'APP_SMOKE_TEST', 'APP_USER_DATA')).toBe(
      false,
    );
    expect(
      isSmokeTestEnabled(
        { APP_SMOKE_TEST: '1', APP_USER_DATA: '   ' },
        'APP_SMOKE_TEST',
        'APP_USER_DATA',
      ),
    ).toBe(false);
    expect(
      isSmokeTestEnabled(
        { APP_SMOKE_TEST: '0', APP_USER_DATA: '/tmp/profile' },
        'APP_SMOKE_TEST',
        'APP_USER_DATA',
      ),
    ).toBe(false);
  });
});

describe('runBootSmokeTest', () => {
  let dir: string;

  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), 'electron-kit-smoke-'));
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
    vi.restoreAllMocks();
  });

  const readReport = (): SmokeReport =>
    JSON.parse(readFileSync(path.join(dir, SMOKE_REPORT_FILE), 'utf8')) as SmokeReport;

  it('writes a passing report and calls quit after load, render probe, and custom check succeed', async () => {
    const { window, webContents } = fakeWindow({
      origin: 'app://bundle',
      hasBridge: true,
      hasNodeGlobals: false,
      rendered: true,
    });
    const quit = vi.fn();
    const exit = vi.fn();

    runBootSmokeTest(window, {
      appName: 'Example App',
      version: '2026.12.0',
      bridgeName: 'exampleApp',
      expectedOrigin: 'app://bundle',
      reportDir: dir,
      check: () => Promise.resolve({ sqliteVersion: '3.50.0' }),
      quit,
      exit,
    });

    webContents.emit('did-finish-load');
    await flush();

    expect(quit).toHaveBeenCalledOnce();
    expect(exit).not.toHaveBeenCalled();
    expect(readReport()).toMatchObject({
      ok: true,
      app: 'Example App',
      version: '2026.12.0',
      origin: 'app://bundle',
      bridge: 'exampleApp',
      rendered: true,
      details: { sqliteVersion: '3.50.0' },
    });
  });

  it('fails with exit code 1 when the renderer fails to load or crashes', () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { window, webContents } = fakeWindow({});
    const quit = vi.fn();
    const exit = vi.fn();

    runBootSmokeTest(window, {
      appName: 'Example App',
      version: '2026.12.0',
      bridgeName: 'exampleApp',
      expectedOrigin: 'app://bundle',
      reportDir: dir,
      quit,
      exit,
    });

    // Subframe failure and ERR_ABORTED are ignored.
    webContents.emit('did-fail-load', {}, -6, 'ERR_FILE_NOT_FOUND', 'app://bundle/x', false);
    webContents.emit('did-fail-load', {}, -3, 'ERR_ABORTED', 'app://bundle/', true);
    expect(exit).not.toHaveBeenCalled();

    webContents.emit('did-fail-load', {}, -6, 'ERR_FILE_NOT_FOUND', 'app://bundle/', true);
    expect(exit).toHaveBeenCalledExactlyOnceWith(1);
    expect(quit).not.toHaveBeenCalled();
    expect(readReport()).toMatchObject({
      ok: false,
      error: 'Renderer failed to load app://bundle/: ERR_FILE_NOT_FOUND (-6)',
    });
  });

  it('fails when the bridge is missing, Node globals leak, console errors occur, or check rejects', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);

    const cases: {
      probe: unknown;
      consoleError?: string;
      check?: () => Promise<Readonly<Record<string, unknown>>>;
      expected: string;
    }[] = [
      {
        probe: { origin: 'file://', hasBridge: true, hasNodeGlobals: false, rendered: true },
        expected: 'Unexpected renderer origin: file:// (expected app://bundle)',
      },
      {
        probe: { origin: 'app://bundle', hasBridge: false, hasNodeGlobals: false, rendered: true },
        expected: 'Preload bridge window.exampleApp is missing.',
      },
      {
        probe: { origin: 'app://bundle', hasBridge: true, hasNodeGlobals: true, rendered: true },
        expected: 'Node globals are exposed in the renderer.',
      },
      {
        probe: { origin: 'app://bundle', hasBridge: true, hasNodeGlobals: false, rendered: false },
        expected: 'Renderer root element did not mount.',
      },
      {
        probe: { origin: 'app://bundle', hasBridge: true, hasNodeGlobals: false, rendered: true },
        consoleError: 'Uncaught ReferenceError: broken',
        expected: 'Renderer logged console error: Uncaught ReferenceError: broken',
      },
      {
        probe: { origin: 'app://bundle', hasBridge: true, hasNodeGlobals: false, rendered: true },
        check: () => Promise.reject(new Error('Cannot open database.')),
        expected: 'Cannot open database.',
      },
    ];

    for (const testCase of cases) {
      const { window, webContents } = fakeWindow(testCase.probe);
      const quit = vi.fn();
      const exit = vi.fn();

      runBootSmokeTest(window, {
        appName: 'Example App',
        version: '2026.12.0',
        bridgeName: 'exampleApp',
        expectedOrigin: 'app://bundle',
        reportDir: dir,
        ...(testCase.check === undefined ? {} : { check: testCase.check }),
        quit,
        exit,
      });

      if (testCase.consoleError !== undefined) {
        webContents.emit('console-message', { level: 'error', message: testCase.consoleError });
      }
      webContents.emit('did-finish-load');
      await flush();

      expect(quit).not.toHaveBeenCalled();
      expect(exit).toHaveBeenCalledExactlyOnceWith(1);
      expect(readReport()).toMatchObject({ ok: false, error: testCase.expected });
    }
  });

  it('fails on timeout when the page never finishes loading', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { window } = fakeWindow({});
    const quit = vi.fn();
    const exit = vi.fn();

    runBootSmokeTest(window, {
      appName: 'Example App',
      version: '2026.12.0',
      bridgeName: 'exampleApp',
      expectedOrigin: 'app://bundle',
      reportDir: dir,
      quit,
      exit,
      timeoutMs: 25,
    });

    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(quit).not.toHaveBeenCalled();
    expect(exit).toHaveBeenCalledExactlyOnceWith(1);
    expect(readReport()).toMatchObject({
      ok: false,
      error: 'Timed out after 25 ms waiting for boot smoke test.',
    });
  });
});
