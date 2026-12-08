import type { MediaToolPaths } from '@sg/electron-kit/node';
import { locateMediaTools as locateKitMediaTools } from '@sg/electron-kit/node';
import type { MediaToolInfo } from '@shared/model';
import { ENV } from '@shared/product';
import { execFile } from 'node:child_process';
import path from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export type MediaTools = MediaToolPaths;

/**
 * Finds ffmpeg/ffprobe: `SG_TAG_FFMPEG_DIR`, then binaries bundled with the app (`resources/bin`),
 * then the PATH and well-known install locations.
 */
export function locateMediaTools(resourcesDir: string | null): MediaTools {
  return locateKitMediaTools({ envVar: ENV.ffmpegDir, resourcesDir });
}

/** A tool found by `locateMediaTools`, with the version it reports now. */
export async function describeMediaTool(
  file: string,
  resourcesDir: string | null,
): Promise<MediaToolInfo> {
  let version: string | null = null;
  try {
    const { stdout } = await execFileAsync(file, ['-version'], {
      timeout: 10_000,
      maxBuffer: 1024 * 1024,
      windowsHide: true,
    });
    version = parseToolVersion(stdout);
  } catch {
    // Removed or broken since it was found: no version to show.
  }
  return {
    path: file,
    version,
    bundled: resourcesDir !== null && path.dirname(file) === path.join(resourcesDir, 'bin'),
  };
}

/** `ffmpeg version 7.1.1 Copyright (c) 2000-2025 the FFmpeg developers` → `7.1.1`. */
export function parseToolVersion(output: string): string | null {
  return /^\S+ version (\S+)/.exec(output)?.[1] ?? null;
}
