import { createLogger } from '@shared/log';
import {
  COPYRIGHT,
  ENV,
  FRAMES_DIR,
  LOOKUP_KEY_FILE,
  POSTERS_DIR,
  PRODUCT_NAME,
} from '@shared/product';
import { NEWER_CATALOGUE_MESSAGE } from '@shared/worker-api';
import { app, BrowserWindow, dialog, Menu, safeStorage, session } from 'electron';
import path from 'node:path';
import { registerIpc } from './ipc';
import { LookupKeyStore } from './lookup-key';
import { applicationMenu } from './menu';
import { APP_ORIGIN, contentSecurityPolicy, handleProtocols, registerSchemes } from './protocols';
import { createMainWindow, originOf } from './window';
import { WorkerHost } from './worker-host';

const log = createLogger('main');

/** Set by `pnpm dev`: load the renderer from the Angular dev server instead of the bundle. */
const devServer = process.env[ENV.devServerUrl] ?? null;
const rendererUrl = devServer ?? `${APP_ORIGIN}/`;

/** Separate profile (database, window state), e.g. for development or tests. */
const userDataOverride = process.env[ENV.userData];
if (userDataOverride !== undefined && userDataOverride !== '') {
  app.setPath('userData', path.resolve(userDataOverride));
}

/** What the app says, before it quits, of a catalogue made by a newer version of itself. */
const NEWER_CATALOGUE = {
  title: `${PRODUCT_NAME} cannot open the catalogue`,
  detail: NEWER_CATALOGUE_MESSAGE,
} as const;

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
  Menu.setApplicationMenu(applicationMenu());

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
    onNewerCatalogue: () => {
      // Said once: the worker is not started again. It has closed the catalogue, so nothing is
      // left to end cleanly.
      dialog.showErrorBox(NEWER_CATALOGUE.title, NEWER_CATALOGUE.detail);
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

  const trustedOrigin = originOf(rendererUrl);
  if (trustedOrigin === null) {
    throw new Error(`Not a URL to load the interface from: ${rendererUrl}`);
  }
  handleProtocols(
    path.join(app.getAppPath(), 'dist', 'renderer', 'browser'),
    path.join(dataDir, POSTERS_DIR),
    path.join(dataDir, FRAMES_DIR),
  );
  registerIpc(worker, trustedOrigin, keys, dataDir);
  hardenSession();

  const openWindow = (): BrowserWindow =>
    createMainWindow({ url: rendererUrl, preload: path.join(import.meta.dirname, 'preload.cjs') });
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

  let stopped = false;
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

function hardenSession(): void {
  session.defaultSession.setPermissionRequestHandler((_webContents, _permission, callback) => {
    callback(false);
  });
  session.defaultSession.setPermissionCheckHandler(() => false);
  if (devServer !== null) {
    // In production the `app:` protocol handler sets the CSP; here the dev server's responses need it.
    session.defaultSession.webRequest.onHeadersReceived(
      { urls: [`${devServer}/*`] },
      (details, callback) => {
        callback({
          responseHeaders: {
            ...details.responseHeaders,
            'Content-Security-Policy': [contentSecurityPolicy(devServer)],
          },
        });
      },
    );
  }
}
