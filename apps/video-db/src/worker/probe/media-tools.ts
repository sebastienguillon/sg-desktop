import type { MediaToolPaths, MediaToolSearchOptions } from '@sg/electron-kit/node';
import { locateMediaTools as locateKitMediaTools } from '@sg/electron-kit/node';
import { ENV } from '@shared/product';

export type MediaTools = MediaToolPaths;

export type LocateMediaToolsOptions = Pick<MediaToolSearchOptions, 'env' | 'wellKnownDirs'>;

/**
 * Finds ffmpeg/ffprobe: `VIDEO_DB_FFMPEG_DIR`, then binaries bundled with the app
 * (`resources/bin`), then the absolute folders of the PATH and well-known install locations.
 */
export function locateMediaTools(
  resourcesDir: string | null,
  options: LocateMediaToolsOptions = {},
): MediaTools {
  return locateKitMediaTools({ envVar: ENV.ffmpegDir, resourcesDir, ...options });
}
