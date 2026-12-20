/**
 * Sandboxed preload: exposes `window.sgTag` and forwards the indexer's MessagePort to the page.
 * MessagePorts cannot cross `contextBridge`, so they travel via `window.postMessage`.
 */
import { forwardWorkerPort } from '@sg/electron-kit/preload';
import type { DesktopBridge } from '@shared/desktop-api';
import { IpcChannel, WORKER_DISCONNECTED_MESSAGE, WORKER_PORT_MESSAGE } from '@shared/desktop-api';
import type {
  CatalogStatus,
  FileContextMenuAction,
  FileContextMenuRequest,
  TagExportResult,
  TagImportSource,
  TrashFilesResult,
} from '@shared/model';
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
  trashFile: (id) => ipcRenderer.invoke(IpcChannel.trashFile, id) as Promise<void>,
  trashFiles: (ids) => ipcRenderer.invoke(IpcChannel.trashFiles, ids) as Promise<TrashFilesResult>,
  dragFiles: (ids, primaryId) =>
    (primaryId === undefined
      ? ipcRenderer.invoke(IpcChannel.dragFiles, ids)
      : ipcRenderer.invoke(IpcChannel.dragFiles, ids, primaryId)) as Promise<void>,
  showFileContextMenu: (request: FileContextMenuRequest) =>
    ipcRenderer.invoke(
      IpcChannel.showFileContextMenu,
      request,
    ) as Promise<FileContextMenuAction | null>,
  exportTags: () => ipcRenderer.invoke(IpcChannel.exportTags) as Promise<TagExportResult | null>,
  openTagImport: () =>
    ipcRenderer.invoke(IpcChannel.openTagImport) as Promise<TagImportSource | null>,
  openTagStudioImport: () =>
    ipcRenderer.invoke(IpcChannel.openTagStudioImport) as Promise<TagImportSource | null>,
  chooseCatalog: () =>
    ipcRenderer.invoke(IpcChannel.chooseCatalog) as Promise<CatalogStatus | null>,
  latestFfmpegRelease: () => ipcRenderer.invoke(IpcChannel.latestFfmpegRelease) as Promise<string>,
};

contextBridge.exposeInMainWorld(BRIDGE_NAME, bridge);
