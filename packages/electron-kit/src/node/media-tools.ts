import { accessSync, constants, statSync } from 'node:fs';
import path from 'node:path';

/** Resolved paths to `ffmpeg` and `ffprobe`, or `null` when absent. */
export interface MediaToolPaths {
  readonly ffmpeg: string | null;
  readonly ffprobe: string | null;
}

export interface MediaToolSearchOptions {
  /** Environment variable naming an override directory searched first (e.g. `SG_TAG_FFMPEG_DIR`). */
  readonly envVar?: string;
  /** Electron's `process.resourcesPath`, checked at `<resourcesDir>/bin`, or `null`. */
  readonly resourcesDir?: string | null;
  /** Environment map to read `envVar` and `PATH` from. Defaults to `process.env`. */
  readonly env?: Readonly<Record<string, string | undefined>>;
  /** Fallback directories checked after `PATH`. Defaults to `WELL_KNOWN_MEDIA_DIRS`. */
  readonly wellKnownDirs?: readonly string[];
}

/** Package-manager locations that GUI-launched apps do not get on their PATH (macOS, Linux). */
export const WELL_KNOWN_MEDIA_DIRS: readonly string[] =
  process.platform === 'win32'
    ? []
    : ['/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', '/snap/bin'];

/**
 * The absolute folders of `value`, a PATH, in order. Relative entries are left out: apps never run
 * a program found relative to whichever directory they were started from.
 */
export function pathDirs(value: string | undefined): string[] {
  return (value ?? '')
    .split(path.delimiter)
    .map((dir) => dir.trim().replace(/^"(.*)"$/, '$1'))
    .filter((dir) => dir !== '' && path.isAbsolute(dir));
}

/**
 * Directories searched for `ffmpeg` and `ffprobe`, in priority order: the app's override
 * environment variable, `<resourcesDir>/bin`, absolute `PATH` entries, and well-known locations.
 */
export function mediaToolSearchDirs(options: MediaToolSearchOptions = {}): string[] {
  const env = options.env ?? process.env;
  const wellKnownDirs = options.wellKnownDirs ?? WELL_KNOWN_MEDIA_DIRS;
  const override = options.envVar === undefined ? undefined : env[options.envVar];
  const resourcesDir = options.resourcesDir ?? null;
  return [
    override,
    resourcesDir === null ? undefined : path.join(resourcesDir, 'bin'),
    ...pathDirs(env['PATH']),
    ...wellKnownDirs,
  ].filter((dir): dir is string => dir !== undefined && dir.trim() !== '');
}

/**
 * First executable regular file named `name` (with `.exe` on Windows) in `dirs`, or `null`.
 * Directories sharing the same name are ignored.
 */
export function findExecutable(name: string, dirs: readonly string[]): string | null {
  const file = process.platform === 'win32' ? `${name}.exe` : name;
  for (const dir of dirs) {
    // Entries from override variables or caller lists may be quoted on Windows.
    const candidate = path.resolve(dir.trim().replace(/^"(.*)"$/, '$1'), file);
    try {
      accessSync(candidate, constants.X_OK);
      if (statSync(candidate).isFile()) {
        return candidate;
      }
    } catch {
      // Not here; keep looking.
    }
  }
  return null;
}

/**
 * Finds `ffmpeg` and `ffprobe` across the override directory, `<resourcesDir>/bin`, absolute `PATH`
 * entries, and well-known package-manager locations. Never returns bare executable names.
 */
export function locateMediaTools(options: MediaToolSearchOptions = {}): MediaToolPaths {
  const dirs = mediaToolSearchDirs(options);
  return {
    ffmpeg: findExecutable('ffmpeg', dirs),
    ffprobe: findExecutable('ffprobe', dirs),
  };
}
