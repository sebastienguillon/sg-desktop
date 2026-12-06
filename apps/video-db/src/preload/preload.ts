/**
 * Sandboxed preload: exposes `window[BRIDGE_NAME]` and forwards the worker's MessagePort to the
 * page. MessagePorts cannot cross `contextBridge`, so they travel via `window.postMessage`.
 */
import type { DesktopBridge } from '@shared/desktop-api';
import { IpcChannel, WORKER_PORT_MESSAGE } from '@shared/desktop-api';
import type { ExportSummary, LookupKeyStatus } from '@shared/model';
import { BRIDGE_NAME } from '@shared/product';
import { contextBridge, ipcRenderer } from 'electron';

ipcRenderer.on(IpcChannel.workerPort, (event) => {
  window.postMessage(WORKER_PORT_MESSAGE, window.location.origin, [...event.ports]);
});

const bridge: DesktopBridge = {
  platform: process.platform,
  requestWorkerPort: () => {
    ipcRenderer.send(IpcChannel.requestWorkerPort);
  },
  pickFolder: () => ipcRenderer.invoke(IpcChannel.pickFolder) as Promise<string | null>,
  openFile: (id) => ipcRenderer.invoke(IpcChannel.openFile, id) as Promise<void>,
  revealFile: (id) => ipcRenderer.invoke(IpcChannel.revealFile, id) as Promise<void>,
  exportCatalogue: () =>
    ipcRenderer.invoke(IpcChannel.exportCatalogue) as Promise<ExportSummary | null>,
  lookupKeyStatus: () => ipcRenderer.invoke(IpcChannel.lookupKeyStatus) as Promise<LookupKeyStatus>,
  setLookupKey: (key) =>
    ipcRenderer.invoke(IpcChannel.setLookupKey, key) as Promise<LookupKeyStatus>,
};

contextBridge.exposeInMainWorld(BRIDGE_NAME, bridge);
