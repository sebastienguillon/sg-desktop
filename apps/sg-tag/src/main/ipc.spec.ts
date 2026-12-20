import type { WorkerHost } from '@sg/electron-kit/main';
import { IpcChannel } from '@shared/desktop-api';
import type { WorkerHostApi } from '@shared/worker-api';
import type {
  IpcMainEvent,
  IpcMainInvokeEvent,
  MenuItemConstructorOptions,
  WebContents,
} from 'electron';
import path from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { parseContextMenuRequest, parseFileId, parseFileIds, registerIpc } from './ipc';

type HandleFn = (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown;
type OnFn = (event: IpcMainEvent, ...args: unknown[]) => void;

const electron = vi.hoisted(() => {
  const handles = new Map<string, HandleFn>();
  const listeners = new Map<string, OnFn>();
  return {
    handles,
    listeners,
    app: {
      getPath: vi.fn((name: string) => path.resolve(`/home/alex/${name}`)),
      getVersion: vi.fn(() => '2026.12.0'),
      getFileIcon: vi.fn(() => Promise.resolve({ isEmpty: (): boolean => false })),
    },
    BrowserWindow: {
      fromWebContents: vi.fn(() => null),
    },
    dialog: {
      showOpenDialog: vi.fn(),
      showSaveDialog: vi.fn(),
    },
    ipcMain: {
      handle: vi.fn((channel: string, handler: HandleFn) => {
        handles.set(channel, handler);
      }),
      on: vi.fn((channel: string, listener: OnFn) => {
        listeners.set(channel, listener);
      }),
    },
    Menu: {
      buildFromTemplate: vi.fn((template: MenuItemConstructorOptions[]) => ({
        template,
        popup: vi.fn((options?: { readonly callback?: () => void }) => {
          options?.callback?.();
        }),
      })),
    },
    nativeImage: {
      createFromBuffer: vi.fn(() => ({ isEmpty: (): boolean => false })),
    },
    net: {
      fetch: vi.fn(),
    },
    shell: {
      openPath: vi.fn(() => Promise.resolve('')),
      showItemInFolder: vi.fn(),
      trashItem: vi.fn(() => Promise.resolve()),
    },
  };
});

vi.mock('electron', () => ({
  app: electron.app,
  BrowserWindow: electron.BrowserWindow,
  dialog: electron.dialog,
  ipcMain: electron.ipcMain,
  Menu: electron.Menu,
  nativeImage: electron.nativeImage,
  net: electron.net,
  shell: electron.shell,
}));

const ORIGIN = 'app://bundle';
const DATA_DIR = path.resolve('/home/alex/data');

function eventFrom(url: string | null): IpcMainInvokeEvent {
  return {
    sender: {
      isDestroyed: () => false,
      startDrag: vi.fn(),
    } as unknown as WebContents,
    senderFrame: url === null ? null : { url },
  } as unknown as IpcMainInvokeEvent;
}

describe('parseFileId', () => {
  it('accepts positive safe integers and rejects anything else', () => {
    expect(parseFileId(1)).toBe(1);
    expect(parseFileId(42)).toBe(42);
    for (const bad of [
      0,
      -1,
      1.5,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      '1',
      null,
      undefined,
      {},
    ]) {
      expect(() => parseFileId(bad)).toThrow('Invalid id.');
    }
  });
});

describe('parseFileIds and parseContextMenuRequest', () => {
  it('accepts non-empty arrays of positive safe integers and rejects anything else', () => {
    expect(parseFileIds([1, 2, 3])).toEqual([1, 2, 3]);
    for (const bad of [[], '1', null, undefined, {}]) {
      expect(() => parseFileIds(bad)).toThrow('Invalid ids.');
    }
    expect(() => parseFileIds([1, 0])).toThrow('Invalid id.');
  });

  it('validates every field of a context menu request', () => {
    const valid = {
      count: 2,
      canOpen: false,
      canReveal: false,
      allFavorites: true,
      canDelete: true,
      missingOnly: false,
    };
    expect(parseContextMenuRequest(valid)).toEqual(valid);
    for (const bad of [
      null,
      'menu',
      { ...valid, count: 0 },
      { ...valid, canDelete: 'yes' },
      { ...valid, missingOnly: undefined },
    ]) {
      expect(() => parseContextMenuRequest(bad)).toThrow('Invalid context menu request.');
    }
  });
});

describe('registerIpc', () => {
  let worker: {
    readonly call: ReturnType<typeof vi.fn>;
    readonly connect: ReturnType<typeof vi.fn>;
  };

  beforeEach(() => {
    electron.handles.clear();
    electron.listeners.clear();
    vi.clearAllMocks();
    worker = {
      call: vi.fn(),
      connect: vi.fn(),
    };
    registerIpc(
      worker as unknown as Pick<WorkerHost<WorkerHostApi>, 'call' | 'connect'>,
      ORIGIN,
      DATA_DIR,
    );
  });

  const invoke = async (
    channel: string,
    url: string | null,
    ...args: unknown[]
  ): Promise<unknown> => {
    const handler = electron.handles.get(channel);
    if (handler === undefined) {
      throw new Error(`No handler registered for ${channel}.`);
    }
    return await handler(eventFrom(url), ...args);
  };

  it('rejects every handle channel from an untrusted or closed frame', async () => {
    const channels = [
      IpcChannel.pickFolder,
      IpcChannel.openFile,
      IpcChannel.revealFile,
      IpcChannel.trashFile,
      IpcChannel.trashFiles,
      IpcChannel.dragFiles,
      IpcChannel.showFileContextMenu,
      IpcChannel.exportTags,
      IpcChannel.openTagImport,
      IpcChannel.openTagStudioImport,
      IpcChannel.chooseCatalog,
      IpcChannel.latestFfmpegRelease,
    ];
    for (const channel of channels) {
      await expect(invoke(channel, 'https://evil.example/'), channel).rejects.toThrow(
        /Refused .+ from https:\/\/evil\.example\/\./,
      );
      await expect(invoke(channel, null), channel).rejects.toThrow(
        /Refused .+ from a closed frame\./,
      );
    }
    expect(worker.call).not.toHaveBeenCalled();
    expect(electron.dialog.showOpenDialog).not.toHaveBeenCalled();
    expect(electron.dialog.showSaveDialog).not.toHaveBeenCalled();
    expect(electron.shell.openPath).not.toHaveBeenCalled();
  });

  it('connects the worker port for trusted senders only', () => {
    const listener = electron.listeners.get(IpcChannel.requestWorkerPort);
    expect(listener).toBeDefined();

    listener?.(eventFrom('https://evil.example/') as unknown as IpcMainEvent);
    listener?.(eventFrom(null) as unknown as IpcMainEvent);
    expect(worker.connect).not.toHaveBeenCalled();

    const trusted = eventFrom('app://bundle/index.html');
    listener?.(trusted as unknown as IpcMainEvent);
    expect(worker.connect).toHaveBeenCalledExactlyOnceWith(trusted.sender);
  });

  it('validates file ids before calling the worker or shell', async () => {
    for (const channel of [IpcChannel.openFile, IpcChannel.revealFile, IpcChannel.trashFile]) {
      await expect(invoke(channel, `${ORIGIN}/`, '1'), channel).rejects.toThrow('Invalid id.');
      await expect(invoke(channel, `${ORIGIN}/`, 0), channel).rejects.toThrow('Invalid id.');
      await expect(invoke(channel, `${ORIGIN}/`, -5), channel).rejects.toThrow('Invalid id.');
    }
    await expect(invoke(IpcChannel.dragFiles, `${ORIGIN}/`, [])).rejects.toThrow('Invalid ids.');
    await expect(invoke(IpcChannel.dragFiles, `${ORIGIN}/`, [1], 0)).rejects.toThrow('Invalid id.');
    expect(worker.call).not.toHaveBeenCalled();
  });

  it('starts a native file drag for trusted senders with validated ids', async () => {
    const handler = electron.handles.get(IpcChannel.dragFiles);
    expect(handler).toBeDefined();
    const startDrag = vi.fn();
    const fakeIcon = { isEmpty: () => false };
    electron.nativeImage.createFromBuffer.mockReturnValueOnce(fakeIcon);
    const event = {
      sender: { isDestroyed: () => false, startDrag } as unknown as WebContents,
      senderFrame: { url: `${ORIGIN}/` },
    } as unknown as IpcMainInvokeEvent;
    worker.call.mockResolvedValueOnce({
      paths: ['/media/photos/a.jpg', '/media/photos/b.jpg'],
      iconPng: new Uint8Array([1, 2, 3]),
    });

    await handler?.(event, [7, 8], 8);

    expect(worker.call).toHaveBeenCalledWith('prepareDrag', [7, 8], 8);
    expect(startDrag).toHaveBeenCalledWith({
      file: '/media/photos/a.jpg',
      files: ['/media/photos/a.jpg', '/media/photos/b.jpg'],
      icon: fakeIcon,
    });
  });

  it('picks a folder, opens and reveals files, and trashes duplicates for trusted senders', async () => {
    electron.dialog.showOpenDialog.mockResolvedValueOnce({
      canceled: false,
      filePaths: ['/media/photos'],
    });
    expect(await invoke(IpcChannel.pickFolder, `${ORIGIN}/`)).toBe('/media/photos');

    electron.dialog.showOpenDialog.mockResolvedValueOnce({ canceled: true, filePaths: [] });
    expect(await invoke(IpcChannel.pickFolder, `${ORIGIN}/`)).toBeNull();

    worker.call.mockResolvedValueOnce('/media/photos/a.jpg');
    await invoke(IpcChannel.openFile, `${ORIGIN}/`, 7);
    expect(worker.call).toHaveBeenCalledWith('resolvePath', 7);
    expect(electron.shell.openPath).toHaveBeenCalledWith('/media/photos/a.jpg');

    worker.call.mockResolvedValueOnce('/media/photos/b.jpg');
    electron.shell.openPath.mockResolvedValueOnce('No application found');
    await expect(invoke(IpcChannel.openFile, `${ORIGIN}/`, 8)).rejects.toThrow(
      'No application found',
    );

    worker.call.mockResolvedValueOnce('/media/photos/c.jpg');
    await invoke(IpcChannel.revealFile, `${ORIGIN}/`, 9);
    expect(electron.shell.showItemInFolder).toHaveBeenCalledWith('/media/photos/c.jpg');

    worker.call.mockResolvedValueOnce('/media/photos/dup.jpg');
    worker.call.mockResolvedValueOnce(undefined);
    await invoke(IpcChannel.trashFile, `${ORIGIN}/`, 10);
    expect(worker.call).toHaveBeenCalledWith('prepareTrash', 10);
    expect(electron.shell.trashItem).toHaveBeenCalledWith('/media/photos/dup.jpg');

    worker.call.mockResolvedValueOnce({
      toTrash: [{ id: 11, name: 'shot.jpg', path: '/media/photos/shot.jpg' }],
      toForget: [],
      skippedOffline: 0,
    });
    worker.call.mockResolvedValueOnce(undefined);
    expect(await invoke(IpcChannel.trashFiles, `${ORIGIN}/`, [11])).toEqual({
      trashed: [11],
      forgotten: [],
      skippedOffline: 0,
      failed: [],
    });
    expect(worker.call).toHaveBeenCalledWith('prepareDeleteFiles', [11]);
    expect(electron.shell.trashItem).toHaveBeenCalledWith('/media/photos/shot.jpg');
    expect(worker.call).toHaveBeenCalledWith('settleDeleteFiles', {
      trashed: [11],
      forgotten: [],
      failed: [],
    });
  });

  it('builds a native context menu and returns the clicked action or null when dismissed', async () => {
    const fakeWindow = {} as Electron.BrowserWindow;
    electron.BrowserWindow.fromWebContents.mockReturnValue(fakeWindow as never);
    let captured: MenuItemConstructorOptions[] = [];
    electron.Menu.buildFromTemplate.mockImplementationOnce(
      (template: MenuItemConstructorOptions[]) => {
        captured = template;
        return {
          template,
          popup: vi.fn((options?: { readonly callback?: () => void }) => {
            options?.callback?.();
            const deleteItem = template.find((item) => item.label?.includes('Move to') === true);
            deleteItem?.click?.({} as Electron.MenuItem, undefined, {});
          }),
        };
      },
    );

    const chosen = await invoke(IpcChannel.showFileContextMenu, `${ORIGIN}/`, {
      count: 1,
      canOpen: true,
      canReveal: true,
      allFavorites: false,
      canDelete: true,
      missingOnly: false,
    });
    expect(chosen).toBe('delete');
    expect(captured.map((item) => item.label).filter(Boolean)).toEqual([
      'Open',
      expect.stringMatching(/^Show in /),
      'Add to favorites',
      expect.stringMatching(/^Move to (Trash|Recycle Bin)…$/),
    ]);

    const dismissed = await invoke(IpcChannel.showFileContextMenu, `${ORIGIN}/`, {
      count: 3,
      canOpen: false,
      canReveal: false,
      allFavorites: true,
      canDelete: true,
      missingOnly: true,
    });
    expect(dismissed).toBeNull();
  });

  it('exports tags outside the data folder and opens tag and catalog imports', async () => {
    const outFile = path.resolve('/home/alex/exports/tags.jsonl');
    electron.dialog.showSaveDialog.mockResolvedValueOnce({ canceled: false, filePath: outFile });
    worker.call.mockResolvedValueOnce({ tags: 3, files: 10, truncatedFiles: 0 });
    expect(await invoke(IpcChannel.exportTags, `${ORIGIN}/`)).toEqual({
      tags: 3,
      files: 10,
      truncatedFiles: 0,
    });
    expect(worker.call).toHaveBeenCalledWith('exportTags', outFile, '2026.12.0');

    const importFile = path.resolve('/home/alex/exports/tags.jsonl');
    electron.dialog.showOpenDialog.mockResolvedValueOnce({
      canceled: false,
      filePaths: [importFile],
    });
    worker.call.mockResolvedValueOnce({ kind: 'export', path: importFile });
    expect(await invoke(IpcChannel.openTagImport, `${ORIGIN}/`)).toEqual({
      kind: 'export',
      path: importFile,
    });

    const studioFolder = path.resolve('/home/alex/studio');
    electron.dialog.showOpenDialog.mockResolvedValueOnce({
      canceled: false,
      filePaths: [studioFolder],
    });
    worker.call.mockResolvedValueOnce({ kind: 'tagstudio', path: studioFolder });
    expect(await invoke(IpcChannel.openTagStudioImport, `${ORIGIN}/`)).toEqual({
      kind: 'tagstudio',
      path: studioFolder,
    });

    const csv = path.resolve('/home/alex/media_catalogue.csv');
    electron.dialog.showOpenDialog.mockResolvedValueOnce({ canceled: false, filePaths: [csv] });
    worker.call.mockResolvedValueOnce({ file: csv, entries: 12 });
    expect(await invoke(IpcChannel.chooseCatalog, `${ORIGIN}/`)).toEqual({
      file: csv,
      entries: 12,
    });
  });
});
