import type { WorkerHost } from '@sg/electron-kit/main';
import { assertTrustedSender, isTrustedSender } from '@sg/electron-kit/main';
import type { DesktopBridge } from '@shared/desktop-api';
import { IpcChannel } from '@shared/desktop-api';
import { PRODUCT_NAME } from '@shared/product';
import type { WorkerHostApi } from '@shared/worker-api';
import type { IpcMainInvokeEvent } from 'electron';
import { BrowserWindow, dialog, ipcMain, shell } from 'electron';
import { exportCatalog } from './catalog-export';
import type { LookupKeyStore } from './lookup-key';

/** Bridge methods the main process answers via `ipcMain.handle`. */
type InvokeMethod = Exclude<keyof DesktopBridge & keyof typeof IpcChannel, 'requestWorkerPort'>;
type Result<K extends InvokeMethod> = Awaited<ReturnType<DesktopBridge[K]>>;

/** A key for TMDb is a few dozen characters, a read access token a few hundred. */
const MAX_KEY_LENGTH = 1_000;

/** Positive safe integer file id from SQLite; throws for anything else. */
export function parseFileId(value: unknown): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value <= 0) {
    throw new Error('Invalid id.');
  }
  return value;
}

/**
 * Main-process services for the renderer: folder picker, open and reveal files, catalog export,
 * worker port, the key for TMDb. Every `handle` entry point rejects untrusted senders and
 * validates its arguments at run time. An export must stay out of `dataDir`, the worker's data
 * folder. The key goes from here to the worker, never back to a window.
 */
export function registerIpc(
  worker: Pick<WorkerHost<WorkerHostApi>, 'call' | 'connect'>,
  trustedOrigin: string,
  keys: Pick<LookupKeyStore, 'status' | 'read' | 'write'>,
  dataDir: string,
): void {
  const handle = <K extends InvokeMethod>(
    method: K,
    handler: (event: IpcMainInvokeEvent, ...args: unknown[]) => Result<K> | Promise<Result<K>>,
  ): void => {
    ipcMain.handle(IpcChannel[method], (event, ...args: unknown[]) => {
      assertTrustedSender(event, trustedOrigin, method);
      return handler(event, ...args);
    });
  };

  const ownerOf = (event: IpcMainInvokeEvent): BrowserWindow | null =>
    BrowserWindow.fromWebContents(event.sender);

  ipcMain.on(IpcChannel.requestWorkerPort, (event) => {
    if (isTrustedSender(event, trustedOrigin)) {
      worker.connect(event.sender);
    }
  });

  handle('pickFolder', async (event) => {
    const options: Electron.OpenDialogOptions = {
      title: 'Add a folder',
      buttonLabel: 'Add Folder',
      properties: ['openDirectory'],
    };
    const owner = ownerOf(event);
    const result = owner
      ? await dialog.showOpenDialog(owner, options)
      : await dialog.showOpenDialog(options);
    return result.canceled ? null : (result.filePaths[0] ?? null);
  });

  handle('openFile', async (_event, id) => {
    const filePath = await worker.call('resolvePath', parseFileId(id));
    if (filePath !== null) {
      const error = await shell.openPath(filePath);
      if (error !== '') {
        throw new Error(error);
      }
    }
  });

  handle('exportCatalog', async (event) => {
    const options: Electron.SaveDialogOptions = {
      title: 'Export the catalog',
      buttonLabel: 'Export',
      defaultPath: `${PRODUCT_NAME} ${new Date().toISOString().slice(0, 10)}.json`,
      filters: [{ name: 'JSON', extensions: ['json'] }],
    };
    const owner = ownerOf(event);
    const result = owner
      ? await dialog.showSaveDialog(owner, options)
      : await dialog.showSaveDialog(options);
    return result.canceled || result.filePath === ''
      ? null
      : exportCatalog(worker, result.filePath, dataDir);
  });

  handle('lookupKeyStatus', () => keys.status);

  handle('setLookupKey', async (_event, key) => {
    if (key !== null && typeof key !== 'string') {
      throw new Error('Invalid key.');
    }
    const given = key === null ? null : key.trim();
    if (given !== null && (given === '' || given.length > MAX_KEY_LENGTH)) {
      throw new Error('This is not a key for TMDb.');
    }
    if (given !== null) {
      // The key is taken only once TMDb has taken it: a mistyped one is said so at once.
      const refused = await worker.call('checkLookupKey', given);
      if (refused !== null) {
        throw new Error(refused);
      }
    }
    const status = keys.write(given);
    await worker.call('setLookupKey', keys.read());
    return status;
  });

  handle('revealFile', async (_event, id) => {
    const filePath = await worker.call('resolvePath', parseFileId(id));
    if (filePath !== null) {
      shell.showItemInFolder(filePath);
    }
  });
}
