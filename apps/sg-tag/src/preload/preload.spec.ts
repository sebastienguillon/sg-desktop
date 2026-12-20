import type { DesktopBridge } from '@shared/desktop-api';
import { IpcChannel, WORKER_DISCONNECTED_MESSAGE, WORKER_PORT_MESSAGE } from '@shared/desktop-api';
import { BRIDGE_NAME } from '@shared/product';
import { afterEach, describe, expect, it, vi } from 'vitest';

type PortListener = (event: { readonly ports: readonly unknown[] }) => void;

const electron = vi.hoisted(() => {
  const listeners = new Map<string, PortListener>();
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
      on: vi.fn((channel: string, listener: PortListener) => {
        listeners.set(channel, listener);
      }),
      send: vi.fn(),
      invoke: vi.fn(() => Promise.resolve(null)),
    },
  };
});

vi.mock('electron', () => ({
  contextBridge: electron.contextBridge,
  ipcRenderer: electron.ipcRenderer,
}));

describe('preload', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('exposes the bridge on window[BRIDGE_NAME] and forwards IPC calls and worker ports', async () => {
    const postMessage = vi.fn();
    vi.stubGlobal('window', {
      location: { origin: 'app://bundle' },
      postMessage,
    });

    await import('./preload');

    expect(electron.exposedName).toBe(BRIDGE_NAME);
    const bridge = electron.exposedBridge;
    expect(bridge).not.toBeNull();
    if (bridge === null) {
      return;
    }

    bridge.requestWorkerPort();
    expect(electron.ipcRenderer.send).toHaveBeenCalledWith(IpcChannel.requestWorkerPort);

    await bridge.pickFolder();
    expect(electron.ipcRenderer.invoke).toHaveBeenCalledWith(IpcChannel.pickFolder);

    await bridge.openFile(12);
    expect(electron.ipcRenderer.invoke).toHaveBeenCalledWith(IpcChannel.openFile, 12);

    await bridge.revealFile(12);
    expect(electron.ipcRenderer.invoke).toHaveBeenCalledWith(IpcChannel.revealFile, 12);

    await bridge.trashFile(12);
    expect(electron.ipcRenderer.invoke).toHaveBeenCalledWith(IpcChannel.trashFile, 12);

    await bridge.trashFiles([12, 13]);
    expect(electron.ipcRenderer.invoke).toHaveBeenCalledWith(IpcChannel.trashFiles, [12, 13]);

    await bridge.dragFiles([12]);
    expect(electron.ipcRenderer.invoke).toHaveBeenCalledWith(IpcChannel.dragFiles, [12]);

    await bridge.dragFiles([12, 13], 13);
    expect(electron.ipcRenderer.invoke).toHaveBeenCalledWith(IpcChannel.dragFiles, [12, 13], 13);

    const menuRequest = {
      count: 2,
      canOpen: false,
      canReveal: false,
      allFavorites: false,
      canDelete: true,
      missingOnly: false,
    };
    await bridge.showFileContextMenu(menuRequest);
    expect(electron.ipcRenderer.invoke).toHaveBeenCalledWith(
      IpcChannel.showFileContextMenu,
      menuRequest,
    );

    await bridge.exportTags();
    expect(electron.ipcRenderer.invoke).toHaveBeenCalledWith(IpcChannel.exportTags);

    await bridge.openTagImport();
    expect(electron.ipcRenderer.invoke).toHaveBeenCalledWith(IpcChannel.openTagImport);

    await bridge.openTagStudioImport();
    expect(electron.ipcRenderer.invoke).toHaveBeenCalledWith(IpcChannel.openTagStudioImport);

    await bridge.chooseCatalog();
    expect(electron.ipcRenderer.invoke).toHaveBeenCalledWith(IpcChannel.chooseCatalog);

    await bridge.latestFfmpegRelease();
    expect(electron.ipcRenderer.invoke).toHaveBeenCalledWith(IpcChannel.latestFfmpegRelease);

    const fakePort = { id: 'port-1' };
    electron.listeners.get(IpcChannel.workerPort)?.({ ports: [fakePort] });
    expect(postMessage).toHaveBeenCalledWith(WORKER_PORT_MESSAGE, 'app://bundle', [fakePort]);

    electron.listeners.get(IpcChannel.workerDisconnected)?.({ ports: [] });
    expect(postMessage).toHaveBeenCalledWith(WORKER_DISCONNECTED_MESSAGE, 'app://bundle');
  });
});
