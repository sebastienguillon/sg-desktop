import type { WorkerHost } from '@sg/electron-kit/main';
import { assertTrustedSender, isTrustedSender } from '@sg/electron-kit/main';
import type { DesktopBridge } from '@shared/desktop-api';
import { IpcChannel } from '@shared/desktop-api';
import type { FileContextMenuAction, FileContextMenuRequest } from '@shared/model';
import { trashLabel } from '@shared/trash';
import type { WorkerHostApi } from '@shared/worker-api';
import type { IpcMainInvokeEvent, MenuItemConstructorOptions } from 'electron';
import { app, BrowserWindow, dialog, ipcMain, Menu, net, shell } from 'electron';
import path from 'node:path';
import { latestFfmpegRelease } from './ffmpeg-release';
import { createFileDragHandler } from './file-drag';
import { exportFileName, exportTags, TAGS_EXPORT_FILTER } from './tag-transfer';
import { trashFile, trashFiles } from './trash';

/** Bridge methods the main process answers via `ipcMain.handle`. */
type InvokeMethod = Exclude<keyof DesktopBridge & keyof typeof IpcChannel, 'requestWorkerPort'>;
type Result<K extends InvokeMethod> = Awaited<ReturnType<DesktopBridge[K]>>;

/** Positive safe integer file id from SQLite; throws for anything else. */
export function parseFileId(value: unknown): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value <= 0) {
    throw new Error('Invalid id.');
  }
  return value;
}

/** Non-empty array of positive safe integer file ids; throws for anything else. */
export function parseFileIds(value: unknown): number[] {
  if (!Array.isArray(value) || value.length === 0) {
    throw new Error('Invalid ids.');
  }
  return value.map((item) => parseFileId(item));
}

/** Runtime validation of the context menu descriptor passed by the renderer. */
export function parseContextMenuRequest(value: unknown): FileContextMenuRequest {
  if (typeof value !== 'object' || value === null) {
    throw new Error('Invalid context menu request.');
  }
  const candidate = value as Record<string, unknown>;
  const count = candidate['count'];
  const canOpen = candidate['canOpen'];
  const canReveal = candidate['canReveal'];
  const allFavorites = candidate['allFavorites'];
  const canDelete = candidate['canDelete'];
  const missingOnly = candidate['missingOnly'];
  if (
    typeof count !== 'number' ||
    !Number.isSafeInteger(count) ||
    count <= 0 ||
    typeof canOpen !== 'boolean' ||
    typeof canReveal !== 'boolean' ||
    typeof allFavorites !== 'boolean' ||
    typeof canDelete !== 'boolean' ||
    typeof missingOnly !== 'boolean'
  ) {
    throw new Error('Invalid context menu request.');
  }
  return { count, canOpen, canReveal, allFavorites, canDelete, missingOnly };
}

function revealMenuLabel(platform: string): string {
  switch (platform) {
    case 'darwin':
      return 'Show in Finder';
    case 'win32':
      return 'Show in Explorer';
    default:
      return 'Show in folder';
  }
}

function deleteMenuLabel(request: FileContextMenuRequest, platform: string): string {
  const trash = trashLabel(platform);
  if (request.missingOnly) {
    return request.count === 1
      ? 'Remove from library…'
      : `Remove ${request.count.toLocaleString('en-US')} files from library…`;
  }
  return request.count === 1
    ? `Move to ${trash}…`
    : `Move ${request.count.toLocaleString('en-US')} files to ${trash}…`;
}

function popupFileContextMenu(
  owner: BrowserWindow,
  request: FileContextMenuRequest,
  platform: string,
): Promise<FileContextMenuAction | null> {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (action: FileContextMenuAction | null): void => {
      if (!settled) {
        settled = true;
        resolve(action);
      }
    };
    const template: MenuItemConstructorOptions[] = [];
    if (request.count === 1) {
      template.push(
        { label: 'Open', enabled: request.canOpen, click: () => finish('open') },
        {
          label: revealMenuLabel(platform),
          enabled: request.canReveal,
          click: () => finish('reveal'),
        },
        { type: 'separator' },
      );
    }
    template.push(
      {
        label: request.allFavorites ? 'Remove from favorites' : 'Add to favorites',
        click: () => finish('favorite'),
      },
      { type: 'separator' },
      {
        label: deleteMenuLabel(request, platform),
        enabled: request.canDelete,
        click: () => finish('delete'),
      },
    );
    const menu = Menu.buildFromTemplate(template);
    // Defer the null fallback one tick: on Windows Electron, popup's callback can run just before
    // the clicked item's handler.
    menu.popup({
      window: owner,
      callback: () => {
        setTimeout(() => {
          finish(null);
        }, 0);
      },
    });
  });
}

/**
 * Main-process services for the renderer: folder picker, open/reveal/trash files, tags export and
 * import, worker port, FFmpeg update check. Every `handle` entry point rejects untrusted senders
 * and validates its arguments at run time. A tags export must stay out of `dataDir`, the indexer's
 * data folder.
 */
export function registerIpc(
  worker: Pick<WorkerHost<WorkerHostApi>, 'call' | 'connect'>,
  trustedOrigin: string,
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
  const startFileDrag = createFileDragHandler(worker);

  // Where the tags dialogs open next, remembered for this session only.
  let exportFolder: string | undefined;
  let importFile: string | undefined;
  let tagStudioFolder: string | undefined;
  let catalogFile: string | undefined;

  ipcMain.on(IpcChannel.requestWorkerPort, (event) => {
    if (isTrustedSender(event, trustedOrigin)) {
      worker.connect(event.sender);
    }
  });

  handle('pickFolder', async (event) => {
    const options: Electron.OpenDialogOptions = {
      title: 'Add a library folder',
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

  handle('revealFile', async (_event, id) => {
    const filePath = await worker.call('resolvePath', parseFileId(id));
    if (filePath !== null) {
      shell.showItemInFolder(filePath);
    }
  });

  handle('trashFile', async (_event, id) => {
    await trashFile(worker, parseFileId(id), (filePath) => shell.trashItem(filePath));
  });

  handle('trashFiles', async (_event, ids) =>
    trashFiles(worker, parseFileIds(ids), (filePath) => shell.trashItem(filePath)),
  );

  handle('dragFiles', (event, rawIds, rawPrimaryId) => {
    const ids = parseFileIds(rawIds);
    const primaryId = rawPrimaryId === undefined ? undefined : parseFileId(rawPrimaryId);
    return startFileDrag(event.sender, ids, primaryId);
  });

  handle('showFileContextMenu', async (event, rawRequest) => {
    const request = parseContextMenuRequest(rawRequest);
    const owner = ownerOf(event);
    if (owner === null) {
      return null;
    }
    return popupFileContextMenu(owner, request, process.platform);
  });

  handle('exportTags', async (event) => {
    const options: Electron.SaveDialogOptions = {
      title: 'Export tags',
      buttonLabel: 'Export',
      defaultPath: path.join(exportFolder ?? app.getPath('documents'), exportFileName(new Date())),
      filters: [TAGS_EXPORT_FILTER],
      properties: ['createDirectory', 'showOverwriteConfirmation'],
    };
    const owner = ownerOf(event);
    const result = owner
      ? await dialog.showSaveDialog(owner, options)
      : await dialog.showSaveDialog(options);
    if (result.canceled || result.filePath === '') {
      return null;
    }
    const exported = await exportTags(worker, result.filePath, {
      appVersion: app.getVersion(),
      dataDir,
    });
    exportFolder = path.dirname(result.filePath);
    return exported;
  });

  handle('openTagImport', async (event) => {
    const options: Electron.OpenDialogOptions = {
      title: 'Import tags',
      buttonLabel: 'Open',
      // After adding a folder or connecting a drive, the same tags export is one Enter away.
      defaultPath: importFile ?? app.getPath('documents'),
      filters: [TAGS_EXPORT_FILTER, { name: 'All files', extensions: ['*'] }],
      properties: ['openFile'],
    };
    const owner = ownerOf(event);
    const result = owner
      ? await dialog.showOpenDialog(owner, options)
      : await dialog.showOpenDialog(options);
    const filePath = result.canceled ? undefined : result.filePaths[0];
    if (filePath === undefined) {
      return null;
    }
    const source = await worker.call('openTagImport', filePath);
    importFile = filePath;
    return source;
  });

  handle('openTagStudioImport', async (event) => {
    const options: Electron.OpenDialogOptions = {
      title: 'Import from TagStudio',
      // macOS shows it in the dialog; elsewhere the title says enough.
      message: 'Choose the folder of a TagStudio library.',
      buttonLabel: 'Choose',
      defaultPath: tagStudioFolder ?? app.getPath('documents'),
      // Its `.TagStudio` folder can be chosen too.
      properties: ['openDirectory', 'showHiddenFiles'],
    };
    const owner = ownerOf(event);
    const result = owner
      ? await dialog.showOpenDialog(owner, options)
      : await dialog.showOpenDialog(options);
    const folder = result.canceled ? undefined : result.filePaths[0];
    if (folder === undefined) {
      return null;
    }
    const source = await worker.call('openTagStudioImport', folder);
    tagStudioFolder = folder;
    return source;
  });

  handle('chooseCatalog', async (event) => {
    const options: Electron.OpenDialogOptions = {
      title: 'Choose a classification catalog',
      buttonLabel: 'Choose',
      defaultPath: catalogFile ?? app.getPath('documents'),
      filters: [
        { name: 'Classification catalogs', extensions: ['csv'] },
        { name: 'All files', extensions: ['*'] },
      ],
      properties: ['openFile'],
    };
    const owner = ownerOf(event);
    const result = owner
      ? await dialog.showOpenDialog(owner, options)
      : await dialog.showOpenDialog(options);
    const filePath = result.canceled ? undefined : result.filePaths[0];
    if (filePath === undefined) {
      return null;
    }
    // Next time, the dialog opens where this one was: a newer checkpoint sits beside it.
    catalogFile = filePath;
    return worker.call('openCatalog', filePath);
  });

  handle('latestFfmpegRelease', () => latestFfmpegRelease((url, init) => net.fetch(url, init)));
}
