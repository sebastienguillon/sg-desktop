/**
 * Every product-specific literal of the shell, in one place: an app built on the same shell changes
 * this file, not the code around it. The build files that cannot import it (`package.json`,
 * `electron-builder.yml`, `index.html`) repeat the name.
 */
export const PRODUCT_NAME = 'SG Tag';

export const COPYRIGHT = 'Copyright © 2026 Sébastien Guillon';

/** `window[BRIDGE_NAME]`: what the preload script exposes to the renderer. */
export const BRIDGE_NAME = 'sgTag';

/** Prefix of the messages that carry a MessagePort from one process to another. */
export const MESSAGE_PREFIX = 'sg-tag';

/** Environment variables read at startup; `scripts/dev.ts` sets them. */
export const ENV = {
  /** Load the renderer from the Angular dev server instead of the bundle. */
  devServerUrl: 'SG_TAG_DEV_SERVER_URL',
  /** Separate profile (database, thumbnails, window state), e.g. for development or tests. */
  userData: 'SG_TAG_USER_DATA',
  /** Folder whose ffmpeg and ffprobe are tried before bundled or PATH binaries. */
  ffmpegDir: 'SG_TAG_FFMPEG_DIR',
  /** Packaged boot smoke-test mode (requires `userData` to be set too). */
  smokeTest: 'SG_TAG_SMOKE_TEST',
} as const;

/** Name of the utility process that owns the index, as the OS lists it. */
export const WORKER_SERVICE_NAME = 'SG Tag Indexer';

/** The library database, in the app's data folder. */
export const DATABASE_FILE = 'library.db';

/** The folder of cached thumbnails, in the app's data folder. */
export const THUMBNAILS_DIR = 'thumbnails';
