import { IpcChannel } from '@shared/desktop-api';
import type { LookupKeyStatus } from '@shared/model';
import { PRODUCT_NAME } from '@shared/product';
import type { IpcMainEvent, IpcMainInvokeEvent } from 'electron';
import { BrowserWindow, dialog, ipcMain, shell } from 'electron';
import type { LookupKeyStore } from './lookup-key';
import { exportCatalogue } from './catalogue-export';
import { originOf } from './window';
import type { WorkerHost } from './worker-host';

/** A key for TMDb is a few dozen characters, a read access token a few hundred. */
const MAX_KEY_LENGTH = 1_000;

/**
 * Main-process services for the renderer: folder picker, open and reveal files, catalogue export,
 * worker port, the key for TMDb. `trustedOrigin` is the origin of the renderer, as `originOf` gives
 * it: no other page may call the main process. An export must stay out of `dataDir`, the worker's
 * data folder. The key goes from here to the worker, never back to a window.
 */
export function registerIpc(
  worker: WorkerHost,
  trustedOrigin: string,
  keys: LookupKeyStore,
  dataDir: string,
): void {
  const trusted = (event: IpcMainEvent | IpcMainInvokeEvent): boolean => {
    const url = event.senderFrame?.url;
    return url !== undefined && originOf(url) === trustedOrigin;
  };

  const ownerOf = (event: IpcMainInvokeEvent): BrowserWindow | null =>
    BrowserWindow.fromWebContents(event.sender);

  const isFileId = (id: unknown): id is number =>
    typeof id === 'number' && Number.isSafeInteger(id);

  const resolvePath = async (event: IpcMainInvokeEvent, id: unknown): Promise<string | null> => {
    if (!trusted(event) || !isFileId(id)) {
      return null;
    }
    return worker.call('resolvePath', id);
  };

  ipcMain.on(IpcChannel.requestWorkerPort, (event) => {
    if (trusted(event)) {
      worker.connect(event.sender);
    }
  });

  ipcMain.handle(IpcChannel.pickFolder, async (event) => {
    if (!trusted(event)) {
      return null;
    }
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

  ipcMain.handle(IpcChannel.openFile, async (event, id: unknown) => {
    const filePath = await resolvePath(event, id);
    if (filePath !== null) {
      const error = await shell.openPath(filePath);
      if (error !== '') {
        throw new Error(error);
      }
    }
  });

  ipcMain.handle(IpcChannel.exportCatalogue, async (event) => {
    if (!trusted(event)) {
      return null;
    }
    const options: Electron.SaveDialogOptions = {
      title: 'Export the catalogue',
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
      : exportCatalogue(worker, result.filePath, dataDir);
  });

  ipcMain.handle(IpcChannel.lookupKeyStatus, (event): LookupKeyStatus => {
    return trusted(event) ? keys.status : { kept: 'none' };
  });

  ipcMain.handle(IpcChannel.setLookupKey, async (event, key: unknown): Promise<LookupKeyStatus> => {
    if (!trusted(event)) {
      throw new Error('Not allowed.');
    }
    const given = typeof key === 'string' ? key.trim() : '';
    if (key !== null && (given === '' || given.length > MAX_KEY_LENGTH)) {
      throw new Error('This is not a key for TMDb.');
    }
    if (key !== null) {
      // The key is taken only once TMDb has taken it: a mistyped one is said so at once.
      const refused = await worker.call('checkLookupKey', given);
      if (refused !== null) {
        throw new Error(refused);
      }
    }
    const status = keys.write(key === null ? null : given);
    await worker.call('setLookupKey', keys.read());
    return status;
  });

  ipcMain.handle(IpcChannel.revealFile, async (event, id: unknown) => {
    const filePath = await resolvePath(event, id);
    if (filePath !== null) {
      shell.showItemInFolder(filePath);
    }
  });
}
