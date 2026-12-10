import {
  APP_ORIGIN,
  guardSessionEnd,
  hardenSession,
  installProcessGuards,
  isSmokeTestEnabled,
  runBootSmokeTest,
  setAppMenu,
  trustedOriginOf,
  WINDOW_STATE_FILE,
  WorkerHost,
} from '@sg/electron-kit/main';
import { createLogger } from '@sg/electron-kit/shared';
import { IpcChannel } from '@shared/desktop-api';
import {
  BRIDGE_NAME,
  COPYRIGHT,
  ENV,
  FRAMES_DIR,
  LOOKUP_KEY_FILE,
  POSTERS_DIR,
  PRODUCT_NAME,
  WORKER_SERVICE_NAME,
} from '@shared/product';
import type { WorkerHostApi } from '@shared/worker-api';
import {
  NEWER_CATALOG_EXIT_CODE,
  NEWER_CATALOG_MESSAGE,
  RENDERER_PORT_MESSAGE,
} from '@shared/worker-api';
import { app, BrowserWindow, dialog, safeStorage } from 'electron';
import path from 'node:path';
import { registerIpc } from './ipc';
import { LookupKeyStore } from './lookup-key';
import { contentSecurityPolicy, handleProtocols, registerSchemes } from './protocols';
import { createMainWindow } from './window';

const log = createLogger('main');

/** Set by `pnpm dev`: load the renderer from the Angular dev server instead of the bundle. */
const devServer = nonEmpty(process.env[ENV.devServerUrl]);
const rendererUrl = devServer ?? `${APP_ORIGIN}/`;

/** Separate profile (database, window state), e.g. for development or tests. */
const userDataOverride = nonEmpty(process.env[ENV.userData]);
if (userDataOverride !== null) {
  app.setPath('userData', path.resolve(userDataOverride));
}
const smokeTest = isSmokeTestEnabled(process.env, ENV.smokeTest, ENV.userData);

/** What the app says, before it quits, of a catalog made by a newer version of itself. */
const NEWER_CATALOG = {
  title: `${PRODUCT_NAME} cannot open the catalog`,
  detail: NEWER_CATALOG_MESSAGE,
} as const;

/** What the app says when the catalog worker stops repeatedly and automatic restarts stop. */
const RESTART_LIMIT = {
  title: `Cannot keep ${PRODUCT_NAME} running`,
  detail: `The catalog worker stopped repeatedly. Close ${PRODUCT_NAME} and open it again.`,
} as const;

installProcessGuards();
registerSchemes();

if (app.requestSingleInstanceLock()) {
  main().catch((error: unknown) => {
    log.error('Startup failed:', error);
    app.exit(1);
  });
} else {
  app.quit();
}

async function main(): Promise<void> {
  await app.whenReady();
  setAppMenu({ dev: !app.isPackaged || devServer !== null });

  // App menu › About (macOS). The version is shown once, not as "version (build)".
  app.setAboutPanelOptions({
    applicationName: PRODUCT_NAME,
    applicationVersion: app.getVersion(),
    version: '',
    copyright: COPYRIGHT,
  });

  const dataDir = app.getPath('userData');
  const keys = new LookupKeyStore(path.join(dataDir, LOOKUP_KEY_FILE), safeStorage);
  const worker: WorkerHost<WorkerHostApi> = new WorkerHost<WorkerHostApi>({
    entry: path.join(import.meta.dirname, 'worker.js'),
    args: [
      `--data-dir=${dataDir}`,
      `--resources-dir=${process.resourcesPath}`,
      `--app-version=${app.getVersion()}`,
    ],
    serviceName: WORKER_SERVICE_NAME,
    rendererPortMessage: RENDERER_PORT_MESSAGE,
    portChannel: IpcChannel.workerPort,
    disconnectChannel: IpcChannel.workerDisconnected,
    label: 'worker',
    newerSchemaExitCode: NEWER_CATALOG_EXIT_CODE,
    onNewerSchema: () => {
      // Said once: the worker is not started again. It has closed the catalog, so nothing is
      // left to end cleanly.
      if (!smokeTest) {
        dialog.showErrorBox(NEWER_CATALOG.title, NEWER_CATALOG.detail);
      }
      app.exit(1);
    },
    onStart: () =>
      // The worker keeps the key for TMDb in memory alone: each new one is given it before
      // renderer ports are connected.
      worker.call('setLookupKey', keys.read()).catch((error: unknown) => {
        log.warn('Cannot give the worker the key for lookups:', error);
      }),
    onRestartLimit: () => {
      if (smokeTest) {
        app.exit(1);
        return;
      }
      dialog.showErrorBox(RESTART_LIMIT.title, RESTART_LIMIT.detail);
    },
  });
  worker.start();

  const trustedOrigin = trustedOriginOf(rendererUrl);
  handleProtocols(
    path.join(app.getAppPath(), 'dist', 'renderer', 'browser'),
    path.join(dataDir, POSTERS_DIR),
    path.join(dataDir, FRAMES_DIR),
  );
  registerIpc(worker, trustedOrigin, keys, dataDir);
  hardenSession({
    devCsp:
      devServer === null ? null : { url: devServer, policy: contentSecurityPolicy(devServer) },
  });

  let stopped = false;
  const openWindow = (): BrowserWindow => {
    const opened = createMainWindow({
      url: rendererUrl,
      preload: path.join(import.meta.dirname, 'preload.cjs'),
      stateFile: path.join(dataDir, WINDOW_STATE_FILE),
      show: !smokeTest,
      recovery: !smokeTest,
    });
    if (process.platform === 'win32') {
      guardSessionEnd(opened, {
        end: () => {
          log.warn('Windows is ending the session: stopping the worker.');
          stopped = true;
          worker.stopNow();
        },
      });
    }
    return opened;
  };
  let window = openWindow();
  if (smokeTest) {
    runBootSmokeTest(window, {
      appName: PRODUCT_NAME,
      version: app.getVersion(),
      bridgeName: BRIDGE_NAME,
      expectedOrigin: APP_ORIGIN,
      reportDir: dataDir,
      check: async () => ({ ...(await worker.call('smokeCheck')) }),
    });
  }

  app.on('second-instance', () => {
    // On macOS the app stays open once its last window is closed.
    if (window.isDestroyed()) {
      window = openWindow();
    }
    if (window.isMinimized()) {
      window.restore();
    }
    window.focus();
  });
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      window = openWindow();
    }
  });
  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') {
      app.quit();
    }
  });

  app.on('before-quit', (event) => {
    if (stopped) {
      return;
    }
    // Let the worker close its database cleanly before exiting.
    event.preventDefault();
    stopped = true;
    void worker.stop().finally(() => {
      app.quit();
    });
  });
}

function nonEmpty(value: string | undefined): string | null {
  return value === undefined || value === '' ? null : value;
}
