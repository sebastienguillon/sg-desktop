import {
  APP_ORIGIN,
  guardSessionEnd,
  hardenSession,
  installProcessGuards,
  trustedOriginOf,
  WINDOW_STATE_FILE,
} from '@sg/electron-kit/main';
import { createLogger } from '@sg/electron-kit/shared';
import {
  COPYRIGHT,
  ENV,
  FRAMES_DIR,
  LOOKUP_KEY_FILE,
  POSTERS_DIR,
  PRODUCT_NAME,
} from '@shared/product';
import { NEWER_CATALOG_MESSAGE } from '@shared/worker-api';
import { app, BrowserWindow, dialog, Menu, safeStorage } from 'electron';
import path from 'node:path';
import { registerIpc } from './ipc';
import { LookupKeyStore } from './lookup-key';
import { applicationMenu } from './menu';
import { contentSecurityPolicy, handleProtocols, registerSchemes } from './protocols';
import { createMainWindow } from './window';
import { WorkerHost } from './worker-host';

const log = createLogger('main');

/** Set by `pnpm dev`: load the renderer from the Angular dev server instead of the bundle. */
const devServer = nonEmpty(process.env[ENV.devServerUrl]);
const rendererUrl = devServer ?? `${APP_ORIGIN}/`;

/** Separate profile (database, window state), e.g. for development or tests. */
const userDataOverride = nonEmpty(process.env[ENV.userData]);
if (userDataOverride !== null) {
  app.setPath('userData', path.resolve(userDataOverride));
}

/** What the app says, before it quits, of a catalog made by a newer version of itself. */
const NEWER_CATALOG = {
  title: `${PRODUCT_NAME} cannot open the catalog`,
  detail: NEWER_CATALOG_MESSAGE,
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
  Menu.setApplicationMenu(applicationMenu({ dev: !app.isPackaged || devServer !== null }));

  // App menu › About (macOS). The version is shown once, not as "version (build)".
  app.setAboutPanelOptions({
    applicationName: PRODUCT_NAME,
    applicationVersion: app.getVersion(),
    version: '',
    copyright: COPYRIGHT,
  });

  const dataDir = app.getPath('userData');
  const keys = new LookupKeyStore(path.join(dataDir, LOOKUP_KEY_FILE), safeStorage);
  const worker = new WorkerHost({
    entry: path.join(import.meta.dirname, 'worker.js'),
    dataDir,
    resourcesDir: process.resourcesPath,
    appVersion: app.getVersion(),
    onNewerCatalog: () => {
      // Said once: the worker is not started again. It has closed the catalog, so nothing is
      // left to end cleanly.
      dialog.showErrorBox(NEWER_CATALOG.title, NEWER_CATALOG.detail);
      app.exit(1);
    },
    onStart: () => {
      // The worker keeps the key for TMDb in memory alone: each new one is given it.
      worker.call('setLookupKey', keys.read()).catch((error: unknown) => {
        log.warn('Cannot give the worker the key for lookups:', error);
      });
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
