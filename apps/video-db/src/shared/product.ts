/**
 * Every product-specific literal of the shell, in one place: an app built on the same shell changes
 * this file, not the code around it. The build files that cannot import it (`package.json`,
 * `electron-builder.yml`, `index.html`) repeat the name.
 */
export const PRODUCT_NAME = 'VideoDB';

export const COPYRIGHT = 'Copyright © 2026 Sébastien Guillon';

/** `window[BRIDGE_NAME]`: what the preload script exposes to the renderer. */
export const BRIDGE_NAME = 'videoDb';

/** Prefix of the messages that carry a MessagePort from one process to another. */
export const MESSAGE_PREFIX = 'video-db';

/** Environment variables read at startup; `scripts/dev.ts` sets them. */
export const ENV = {
  /** Load the renderer from the Angular dev server instead of the bundle. */
  devServerUrl: 'VIDEO_DB_DEV_SERVER_URL',
  /** Separate profile (database, window state), e.g. for development or tests. */
  userData: 'VIDEO_DB_USER_DATA',
  /** Folder whose ffmpeg and ffprobe are tried before bundled or PATH binaries. */
  ffmpegDir: 'VIDEO_DB_FFMPEG_DIR',
  /** Packaged boot smoke-test mode (requires `userData` to be set too). */
  smokeTest: 'VIDEO_DB_SMOKE_TEST',
} as const;

/** Name of the utility process that owns the catalog, as the OS lists it. */
export const WORKER_SERVICE_NAME = 'VideoDB Catalog';

/** The catalog database, in the app's data folder. */
export const DATABASE_FILE = 'catalog.db';

/** The folder of the posters of films, in the app's data folder. */
export const POSTERS_DIR = 'posters';

/** The folder of the frames taken from video files when asked, in the app's data folder. */
export const FRAMES_DIR = 'frames';

/** The file that holds the key for TMDb, encrypted by the system, in the app's data folder. */
export const LOOKUP_KEY_FILE = 'lookup-key';
