/**
 * Every product-specific literal of the shell, in one place: an app built on the same shell changes
 * this file, not the code around it. The build files that cannot import it (`package.json`,
 * `electron-builder.yml`, `index.html`) repeat the name.
 */
export const PRODUCT_NAME = 'Video Tool';

export const COPYRIGHT = 'Copyright © 2026 Sébastien Guillon';

/** `window[BRIDGE_NAME]`: what the preload script exposes to the renderer. */
export const BRIDGE_NAME = 'videoTool';

/** Environment variables read at startup; `scripts/dev.ts` sets them. */
export const ENV = {
  /** Load the renderer from the Angular dev server instead of the bundle. */
  devServerUrl: 'VIDEO_TOOL_DEV_SERVER_URL',
  /** Separate profile (settings, audio list, window state), e.g. for development or tests. */
  userData: 'VIDEO_TOOL_USER_DATA',
  /** Folder whose ffmpeg and ffprobe are tried before bundled or PATH binaries. */
  ffmpegDir: 'VIDEO_TOOL_FFMPEG_DIR',
  /** Packaged boot smoke-test mode (requires `userData` to be set too). */
  smokeTest: 'VIDEO_TOOL_SMOKE_TEST',
} as const;
