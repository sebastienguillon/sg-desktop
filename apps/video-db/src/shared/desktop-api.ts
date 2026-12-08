import type { ExportSummary, LookupKeyStatus } from './model';
import { MESSAGE_PREFIX } from './product';

/** API the preload script exposes to the renderer as `window[BRIDGE_NAME]`. */
export interface DesktopBridge {
  readonly platform: string;
  /** Asks the main process for a MessagePort to the catalog worker (delivered via `window.postMessage`). */
  readonly requestWorkerPort: () => void;
  readonly pickFolder: () => Promise<string | null>;
  /** Opens a file in the system's player for it. */
  readonly openFile: (id: number) => Promise<void>;
  /** Shows a file in the system's file manager. */
  readonly revealFile: (id: number) => Promise<void>;
  /**
   * Asks where, then writes all of the catalog there as JSON. Resolves with what was written, or
   * `null` when the user gave up.
   */
  readonly exportCatalog: () => Promise<ExportSummary | null>;
  /** Whether a key for TMDb is known. The key itself never comes back to the page. */
  readonly lookupKeyStatus: () => Promise<LookupKeyStatus>;
  /**
   * Takes a key for TMDb, once TMDb has taken it; `null` forgets the one there is. Rejects, saying
   * why, when TMDb refuses the key or cannot be reached.
   */
  readonly setLookupKey: (key: string | null) => Promise<LookupKeyStatus>;
}

export const IpcChannel = {
  requestWorkerPort: 'worker:request-port',
  workerPort: 'worker:port',
  workerDisconnected: 'worker:disconnected',
  pickFolder: 'dialog:pick-folder',
  openFile: 'shell:open-file',
  revealFile: 'shell:reveal-file',
  exportCatalog: 'catalog:export',
  lookupKeyStatus: 'lookup:key-status',
  setLookupKey: 'lookup:set-key',
} as const;

/** `window.postMessage` payload used by the preload script to hand the worker port to the page. */
export const WORKER_PORT_MESSAGE = `${MESSAGE_PREFIX}:worker-port`;

/** `window.postMessage` payload used by the preload script when the worker process exits. */
export const WORKER_DISCONNECTED_MESSAGE = `${MESSAGE_PREFIX}:worker-disconnected`;

/**
 * The scheme the posters of films and shows are shown from, `poster://film/12.jpg`, and the frames
 * taken from video files, `poster://frame/<content>.jpg`.
 */
export const POSTER_SCHEME = 'poster';

/** A poster file is the id of its film and the kind of picture it is. */
export const POSTER_FILE = /^\d+\.(?:jpg|png|webp)$/;

/** A frame file is named after the content of the video file it was taken from. */
export const FRAME_FILE = /^[0-9a-f]{32}\.jpg$/;

/**
 * The address of the poster `file`. `version` changes when the poster does: the window keeps
 * pictures it has shown, and would show the old one.
 */
export function posterUrl(file: string, version: number | null): string {
  return `${POSTER_SCHEME}://film/${file}?v=${version ?? 0}`;
}

/** The address of the frame `file`; it never changes, as its name says what it was taken from. */
export function frameUrl(file: string): string {
  return `${POSTER_SCHEME}://frame/${file}`;
}
