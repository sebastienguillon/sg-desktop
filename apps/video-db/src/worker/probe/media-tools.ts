import { ENV } from '@shared/product';
import { accessSync, constants } from 'node:fs';
import path from 'node:path';

export interface MediaTools {
  readonly ffmpeg: string | null;
  readonly ffprobe: string | null;
}

export interface LocateMediaToolsOptions {
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly wellKnownDirs?: readonly string[];
}

/** Package-manager locations that GUI-launched apps do not get on their PATH (macOS, Linux). */
const WELL_KNOWN_DIRS =
  process.platform === 'win32' ? [] : ['/opt/homebrew/bin', '/usr/local/bin', '/usr/bin'];

/**
 * Finds ffmpeg/ffprobe: `VIDEO_DB_FFMPEG_DIR`, then binaries bundled with the app
 * (`resources/bin`), then the absolute folders of the PATH and well-known install locations.
 */
export function locateMediaTools(
  resourcesDir: string | null,
  options: LocateMediaToolsOptions = {},
): MediaTools {
  const env = options.env ?? process.env;
  const wellKnownDirs = options.wellKnownDirs ?? WELL_KNOWN_DIRS;
  const dirs = [
    env[ENV.ffmpegDir],
    resourcesDir === null ? undefined : path.join(resourcesDir, 'bin'),
    ...pathDirs(env['PATH']),
    ...wellKnownDirs,
  ].filter((dir): dir is string => dir !== undefined && dir !== '');
  return { ffmpeg: find('ffmpeg', dirs), ffprobe: find('ffprobe', dirs) };
}

/**
 * The absolute folders of `value`, a PATH, in order. Relative entries are left out: VideoDB never
 * runs a program found from wherever it was started.
 */
export function pathDirs(value: string | undefined): string[] {
  return (
    (value ?? '')
      .split(path.delimiter)
      // PATH entries may be quoted on Windows.
      .map((dir) => dir.trim().replace(/^"(.*)"$/, '$1'))
      .filter((dir) => dir !== '' && path.isAbsolute(dir))
  );
}

function find(name: string, dirs: readonly string[]): string | null {
  const file = process.platform === 'win32' ? `${name}.exe` : name;
  for (const dir of dirs) {
    const candidate = path.join(dir, file);
    try {
      accessSync(candidate, constants.X_OK);
      return candidate;
    } catch {
      // Not here; keep looking.
    }
  }
  return null;
}
