import type { WorkerHost } from '@sg/electron-kit/main';
import { IpcChannel } from '@shared/desktop-api';
import type { LookupKeyStatus } from '@shared/model';
import type { WorkerHostApi } from '@shared/worker-api';
import type { IpcMainEvent, IpcMainInvokeEvent, WebContents } from 'electron';
import path from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { parseFileId, registerIpc } from './ipc';
import type { LookupKeyStore } from './lookup-key';

type HandleFn = (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown;
type OnFn = (event: IpcMainEvent, ...args: unknown[]) => void;

const electron = vi.hoisted(() => {
  const handles = new Map<string, HandleFn>();
  const listeners = new Map<string, OnFn>();
  return {
    handles,
    listeners,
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
    shell: {
      openPath: vi.fn(() => Promise.resolve('')),
      showItemInFolder: vi.fn(),
    },
  };
});

vi.mock('electron', () => ({
  BrowserWindow: electron.BrowserWindow,
  dialog: electron.dialog,
  ipcMain: electron.ipcMain,
  shell: electron.shell,
}));

const ORIGIN = 'app://bundle';
const DATA_DIR = path.resolve('/home/alex/data');

function eventFrom(url: string | null): IpcMainInvokeEvent {
  return {
    sender: {} as WebContents,
    senderFrame: url === null ? null : { url },
  } as unknown as IpcMainInvokeEvent;
}

describe('parseFileId', () => {
  it('accepts positive safe integers and rejects anything else', () => {
    expect(parseFileId(1)).toBe(1);
    expect(parseFileId(99)).toBe(99);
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

describe('registerIpc', () => {
  let worker: {
    readonly call: ReturnType<typeof vi.fn>;
    readonly connect: ReturnType<typeof vi.fn>;
  };
  let keyValue: string | null;
  let keys: Pick<LookupKeyStore, 'status' | 'read' | 'write'>;

  beforeEach(() => {
    electron.handles.clear();
    electron.listeners.clear();
    vi.clearAllMocks();
    worker = {
      call: vi.fn(),
      connect: vi.fn(),
    };
    keyValue = null;
    keys = {
      get status(): LookupKeyStatus {
        return { kept: keyValue === null ? 'none' : 'saved' };
      },
      read: () => keyValue,
      write: vi.fn((next: string | null): LookupKeyStatus => {
        keyValue = next;
        return { kept: next === null ? 'none' : 'saved' };
      }),
    };
    registerIpc(
      worker as unknown as Pick<WorkerHost<WorkerHostApi>, 'call' | 'connect'>,
      ORIGIN,
      keys,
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
      IpcChannel.exportCatalog,
      IpcChannel.lookupKeyStatus,
      IpcChannel.setLookupKey,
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

    const trusted = eventFrom('app://bundle/films');
    listener?.(trusted as unknown as IpcMainEvent);
    expect(worker.connect).toHaveBeenCalledExactlyOnceWith(trusted.sender);
  });

  it('validates file ids and lookup key types at run time', async () => {
    for (const channel of [IpcChannel.openFile, IpcChannel.revealFile]) {
      await expect(invoke(channel, `${ORIGIN}/`, '1'), channel).rejects.toThrow('Invalid id.');
      await expect(invoke(channel, `${ORIGIN}/`, 0), channel).rejects.toThrow('Invalid id.');
      await expect(invoke(channel, `${ORIGIN}/`, -2), channel).rejects.toThrow('Invalid id.');
    }

    for (const badKey of [123, {}, [], undefined, true]) {
      await expect(invoke(IpcChannel.setLookupKey, `${ORIGIN}/`, badKey)).rejects.toThrow(
        'Invalid key.',
      );
    }
    await expect(invoke(IpcChannel.setLookupKey, `${ORIGIN}/`, '   ')).rejects.toThrow(
      'This is not a key for TMDb.',
    );
    await expect(invoke(IpcChannel.setLookupKey, `${ORIGIN}/`, 'x'.repeat(1_001))).rejects.toThrow(
      'This is not a key for TMDb.',
    );
    expect(worker.call).not.toHaveBeenCalled();
  });

  it('handles folder picking, file open/reveal, catalog export and TMDb key updates', async () => {
    electron.dialog.showOpenDialog.mockResolvedValueOnce({
      canceled: false,
      filePaths: ['/media/films'],
    });
    expect(await invoke(IpcChannel.pickFolder, `${ORIGIN}/`)).toBe('/media/films');

    worker.call.mockResolvedValueOnce('/media/films/movie.mkv');
    await invoke(IpcChannel.openFile, `${ORIGIN}/`, 4);
    expect(electron.shell.openPath).toHaveBeenCalledWith('/media/films/movie.mkv');

    worker.call.mockResolvedValueOnce('/media/films/movie.mkv');
    await invoke(IpcChannel.revealFile, `${ORIGIN}/`, 4);
    expect(electron.shell.showItemInFolder).toHaveBeenCalledWith('/media/films/movie.mkv');

    const exportFile = path.resolve('/home/alex/exports/catalog.json');
    electron.dialog.showSaveDialog.mockResolvedValueOnce({ canceled: false, filePath: exportFile });
    worker.call.mockResolvedValueOnce({ titles: 10, files: 12, people: 20 });
    expect(await invoke(IpcChannel.exportCatalog, `${ORIGIN}/`)).toEqual({
      titles: 10,
      files: 12,
      people: 20,
    });
    expect(worker.call).toHaveBeenCalledWith('exportCatalog', exportFile);

    expect(await invoke(IpcChannel.lookupKeyStatus, `${ORIGIN}/`)).toEqual({ kept: 'none' });

    worker.call.mockResolvedValueOnce(null);
    worker.call.mockResolvedValueOnce(undefined);
    expect(await invoke(IpcChannel.setLookupKey, `${ORIGIN}/`, '  token-123  ')).toEqual({
      kept: 'saved',
    });
    expect(worker.call).toHaveBeenCalledWith('checkLookupKey', 'token-123');
    expect(worker.call).toHaveBeenCalledWith('setLookupKey', 'token-123');

    worker.call.mockResolvedValueOnce(undefined);
    expect(await invoke(IpcChannel.setLookupKey, `${ORIGIN}/`, null)).toEqual({ kept: 'none' });
    expect(worker.call).toHaveBeenCalledWith('setLookupKey', null);
  });
});
