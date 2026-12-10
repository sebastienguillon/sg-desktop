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
import { BRIDGE_NAME, COPYRIGHT, ENV, PRODUCT_NAME, WORKER_SERVICE_NAME } from '@shared/product';
import type { WorkerHostApi } from '@shared/worker-api';
import {
  NEWER_LIBRARY_EXIT_CODE,
  NEWER_LIBRARY_MESSAGE,
  RENDERER_PORT_MESSAGE,
} from '@shared/worker-api';
import { app, BrowserWindow, dialog } from 'electron';
import path from 'node:path';
import { registerIpc } from './ipc';
import { contentSecurityPolicy, handleProtocols, registerSchemes } from './protocols';
import { createMainWindow } from './window';

const log = createLogger('main');

/** Set by `pnpm dev`: load the renderer from the Angular dev server instead of the bundle. */
const devServer = nonEmpty(process.env[ENV.devServerUrl]);
const rendererUrl = devServer ?? `${APP_ORIGIN}/`;

/** Separate profile (database, thumbnails, window state), e.g. for development or tests. */
const userDataOverride = nonEmpty(process.env[ENV.userData]);
if (userDataOverride !== null) {
  app.setPath('userData', path.resolve(userDataOverride));
}
const smokeTest = isSmokeTestEnabled(process.env, ENV.smokeTest, ENV.userData);

/** What the app says, before it quits, of a library made by a newer version of the app. */
const NEWER_LIBRARY = {
  title: `${PRODUCT_NAME} cannot open the library`,
  detail: NEWER_LIBRARY_MESSAGE,
} as const;

/** What the app says when the indexer stops repeatedly and automatic restarts stop. */
const RESTART_LIMIT = {
  title: `Cannot keep ${PRODUCT_NAME} running`,
  detail: `The indexer stopped repeatedly. Close ${PRODUCT_NAME} and open it again.`,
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

  // App menu › About SG Tag (macOS). The version is shown once, not as "version (build)".
  app.setAboutPanelOptions({
    applicationName: PRODUCT_NAME,
    applicationVersion: app.getVersion(),
    version: '',
    copyright: COPYRIGHT,
  });

  const dataDir = app.getPath('userData');
  const worker = new WorkerHost<WorkerHostApi>({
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
    label: 'indexer',
    newerSchemaExitCode: NEWER_LIBRARY_EXIT_CODE,
    onNewerSchema: () => {
      // Said once: the indexer is not started again. It has closed the library, so nothing is left
      // to end cleanly.
      if (!smokeTest) {
        dialog.showErrorBox(NEWER_LIBRARY.title, NEWER_LIBRARY.detail);
      }
      app.exit(1);
    },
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
  handleProtocols(worker, path.join(app.getAppPath(), 'dist', 'renderer', 'browser'));
  registerIpc(worker, trustedOrigin, dataDir);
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
          log.warn('Windows is ending the session: stopping the indexer.');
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
    // Let the indexer close its database cleanly before exiting.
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
