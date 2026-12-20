import type {
  CatalogStatus,
  FileContextMenuAction,
  FileContextMenuRequest,
  TagExportResult,
  TagImportSource,
  TrashFilesResult,
} from './model';
import { MESSAGE_PREFIX } from './product';

/** API the preload script exposes to the renderer as `window[BRIDGE_NAME]`. */
export interface DesktopBridge {
  readonly platform: string;
  /** Asks the main process for a MessagePort to the indexer worker (delivered via `window.postMessage`). */
  readonly requestWorkerPort: () => void;
  readonly pickFolder: () => Promise<string | null>;
  readonly openFile: (id: number) => Promise<void>;
  readonly revealFile: (id: number) => Promise<void>;
  /** Moves a file that has an identical copy to the Trash, after giving its tags to the copy. */
  readonly trashFile: (id: number) => Promise<void>;
  /** Moves arbitrary selected files to the Trash / Recycle Bin and removes missing entries. */
  readonly trashFiles: (ids: readonly number[]) => Promise<TrashFilesResult>;
  /** Starts a native OS file drag for `ids`, using `primaryId` (or the first) as the drag icon. */
  readonly dragFiles: (ids: readonly number[], primaryId?: number) => Promise<void>;
  /** Shows the native context menu for the selected files and returns the chosen action, if any. */
  readonly showFileContextMenu: (
    request: FileContextMenuRequest,
  ) => Promise<FileContextMenuAction | null>;
  /** Asks where to save, then exports the tags of every tagged file there; `null` if canceled. */
  readonly exportTags: () => Promise<TagExportResult | null>;
  /**
   * Asks for a tags export and reads it, writing nothing; `null` if canceled. Preview it with
   * `LibraryApi.planTagImport`.
   */
  readonly openTagImport: () => Promise<TagImportSource | null>;
  /**
   * Asks for the folder of a TagStudio library and reads it, writing nothing; `null` if canceled.
   * Preview it with `LibraryApi.planTagImport`.
   */
  readonly openTagStudioImport: () => Promise<TagImportSource | null>;
  /**
   * Asks for a classification catalog (a CSV file) and uses it from then on; `null` if canceled.
   * Rejects, saying why, when the file cannot be used.
   */
  readonly chooseCatalog: () => Promise<CatalogStatus | null>;
  /** The newest FFmpeg release that ffmpeg.org lists, e.g. `9.0.2`; asks ffmpeg.org each time. */
  readonly latestFfmpegRelease: () => Promise<string>;
}

export const IpcChannel = {
  requestWorkerPort: 'worker:request-port',
  workerPort: 'worker:port',
  workerDisconnected: 'worker:disconnected',
  pickFolder: 'dialog:pick-folder',
  openFile: 'shell:open-file',
  revealFile: 'shell:reveal-file',
  trashFile: 'shell:trash-file',
  trashFiles: 'shell:trash-files',
  dragFiles: 'shell:drag-files',
  showFileContextMenu: 'menu:file-context',
  exportTags: 'tags:export',
  openTagImport: 'tags:open-import',
  openTagStudioImport: 'tags:open-tagstudio-import',
  chooseCatalog: 'catalog:choose',
  latestFfmpegRelease: 'updates:latest-ffmpeg',
} as const;

/** `window.postMessage` payload used by the preload script to hand the worker port to the page. */
export const WORKER_PORT_MESSAGE = `${MESSAGE_PREFIX}:worker-port`;

/** `window.postMessage` payload used by the preload script when the worker process exits. */
export const WORKER_DISCONNECTED_MESSAGE = `${MESSAGE_PREFIX}:worker-disconnected`;
