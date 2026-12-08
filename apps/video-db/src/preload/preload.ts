/**
 * Sandboxed preload: exposes `window[BRIDGE_NAME]` and forwards the worker's MessagePort to the
 * page. MessagePorts cannot cross `contextBridge`, so they travel via `window.postMessage`.
 */
import { forwardWorkerPort } from '@sg/electron-kit/preload';
import type { DesktopBridge } from '@shared/desktop-api';
import { IpcChannel, WORKER_DISCONNECTED_MESSAGE, WORKER_PORT_MESSAGE } from '@shared/desktop-api';
import type { ExportSummary, LookupKeyStatus } from '@shared/model';
import { BRIDGE_NAME } from '@shared/product';
import { contextBridge, ipcRenderer } from 'electron';

forwardWorkerPort({
  portChannel: IpcChannel.workerPort,
  portMessage: WORKER_PORT_MESSAGE,
  disconnectChannel: IpcChannel.workerDisconnected,
  disconnectMessage: WORKER_DISCONNECTED_MESSAGE,
});

const bridge: DesktopBridge = {
  platform: process.platform,
  requestWorkerPort: () => {
    ipcRenderer.send(IpcChannel.requestWorkerPort);
  },
  pickFolder: () => ipcRenderer.invoke(IpcChannel.pickFolder) as Promise<string | null>,
  openFile: (id) => ipcRenderer.invoke(IpcChannel.openFile, id) as Promise<void>,
  revealFile: (id) => ipcRenderer.invoke(IpcChannel.revealFile, id) as Promise<void>,
  exportCatalog: () =>
    ipcRenderer.invoke(IpcChannel.exportCatalog) as Promise<ExportSummary | null>,
  lookupKeyStatus: () => ipcRenderer.invoke(IpcChannel.lookupKeyStatus) as Promise<LookupKeyStatus>,
  setLookupKey: (key) =>
    ipcRenderer.invoke(IpcChannel.setLookupKey, key) as Promise<LookupKeyStatus>,
};

contextBridge.exposeInMainWorld(BRIDGE_NAME, bridge);
