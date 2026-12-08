import type { DesktopBridge } from '@shared/desktop-api';
import { IpcChannel } from '@shared/desktop-api';
import { BRIDGE_NAME } from '@shared/product';
import { afterEach, describe, expect, it, vi } from 'vitest';

type IpcListener = (_event: unknown, payload: unknown) => void;

const electron = vi.hoisted(() => {
  const listeners = new Map<string, Set<IpcListener>>();
  let exposedName: string | null = null;
  let exposedBridge: DesktopBridge | null = null;
  return {
    listeners,
    get exposedName() {
      return exposedName;
    },
    get exposedBridge() {
      return exposedBridge;
    },
    contextBridge: {
      exposeInMainWorld: vi.fn((name: string, api: DesktopBridge) => {
        exposedName = name;
        exposedBridge = api;
      }),
    },
    ipcRenderer: {
      on: vi.fn((channel: string, listener: IpcListener) => {
        const set = listeners.get(channel) ?? new Set<IpcListener>();
        set.add(listener);
        listeners.set(channel, set);
      }),
      removeListener: vi.fn((channel: string, listener: IpcListener) => {
        listeners.get(channel)?.delete(listener);
      }),
      send: vi.fn(),
      invoke: vi.fn(() => Promise.resolve(null)),
    },
    webUtils: {
      getPathForFile: vi.fn(() => '/media/clip.mp4'),
    },
  };
});

vi.mock('electron', () => ({
  contextBridge: electron.contextBridge,
  ipcRenderer: electron.ipcRenderer,
  webUtils: electron.webUtils,
}));

describe('preload', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('exposes the bridge on window[BRIDGE_NAME] and forwards invoke, subscriptions and filesOpenedSeen', async () => {
    vi.stubGlobal('window', { addEventListener: vi.fn() });

    await import('./preload');

    expect(electron.exposedName).toBe(BRIDGE_NAME);
    const bridge = electron.exposedBridge;
    expect(bridge).not.toBeNull();
    if (bridge === null) {
      return;
    }

    expect(bridge.pathForFile({} as File)).toBe('/media/clip.mp4');

    await bridge.listItems();
    expect(electron.ipcRenderer.invoke).toHaveBeenCalledWith(IpcChannel.listItems);

    await bridge.copyText('ffmpeg -version');
    expect(electron.ipcRenderer.invoke).toHaveBeenCalledWith(
      IpcChannel.copyText,
      'ffmpeg -version',
    );

    const onItems = vi.fn();
    const stopItems = bridge.onItemsChanged(onItems);
    for (const listener of electron.listeners.get(IpcChannel.itemsChanged) ?? []) {
      listener({}, [{ id: '1' }]);
    }
    expect(onItems).toHaveBeenCalledWith([{ id: '1' }]);
    stopItems();
    expect(electron.ipcRenderer.removeListener).toHaveBeenCalledWith(
      IpcChannel.itemsChanged,
      expect.any(Function),
    );

    const onOpened = vi.fn();
    const stopOpened = bridge.onFilesOpened(onOpened);
    for (const listener of electron.listeners.get(IpcChannel.filesOpened) ?? []) {
      listener({}, 3);
    }
    expect(electron.ipcRenderer.send).toHaveBeenCalledWith(IpcChannel.filesOpenedSeen, 3);
    expect(onOpened).toHaveBeenCalledOnce();
    stopOpened();
  });
});
