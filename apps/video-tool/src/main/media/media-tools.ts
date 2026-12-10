import { findExecutable, mediaToolSearchDirs } from '@sg/electron-kit/node';
import { createLogger, errorMessage } from '@sg/electron-kit/shared';
import { ENV } from '@shared/product';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { execTool } from './exec';

const log = createLogger('media-tools');

/** Version of the on-disk probe cache schema; bump if `MediaTools` fields change. */
const CACHE_VERSION = 1;

export interface LoadMediaToolsOptions {
  /**
   * JSON file caching probed versions, encoders, decoders and feature flags keyed by executable
   * paths, sizes and modification times. Avoids spawning ffmpeg and ffprobe on unchanged launches.
   */
  readonly cacheFile?: string;
  readonly signal?: AbortSignal;
}

export interface MediaTools {
  /** Absolute path of the executable. */
  readonly ffmpeg: string;
  readonly ffprobe: string;
  /** As `ffmpeg -version` reports it, e.g. `7.1-full_build-www.gyan.dev`. */
  readonly version: string;
  /** As `ffprobe -version` reports it: the same as `version` when both come from one build. */
  readonly ffprobeVersion: string;
  /** Both were found in `<resourcesDir>/bin`: shipped with the app, and updated with it. */
  readonly bundled: boolean;
  /** Encoder names, e.g. `libx264`, `aac`: what re-encoding can use with this build. */
  readonly encoders: ReadonlySet<string>;
  /**
   * Codecs this build can decode, by the names ffprobe gives streams, e.g. `aac`. ffmpeg 9.0 names
   * the spatial audio (APAC) of recent iPhones, `apple_apac`, without decoding it.
   */
  readonly decodable: ReadonlySet<string>;
  /** How this ffmpeg spells the options whose names changed over its versions. */
  readonly features: MediaFeatures;
}

/**
 * Options that exact cuts need, which ffmpeg renamed over the years, then dropped the old names:
 * Linux distributions ship versions years apart (Ubuntu 22.04 has 4.4, Debian 13 7.1). Found by
 * trying them once, as builds from git or from distributions have version strings that say little.
 */
export interface MediaFeatures {
  /**
   * The value of `-enc_time_base` that gives encoded frames the timestamps they were read with:
   * `demux` from ffmpeg 6.1, `-1` before it (and no longer in 9.0); `null` when neither works
   * (ffmpeg older than 3.4, which lacks the option): then exact cuts cannot keep the timestamps.
   */
  readonly demuxTimeBase: 'demux' | '-1' | null;
  /**
   * The option that says whether ffmpeg may drop or duplicate frames: `-fps_mode` from ffmpeg 5.1,
   * the global `-vsync` before it (and no longer in 9.0); `null` when neither works.
   */
  readonly fpsMode: '-fps_mode:v' | '-vsync' | null;
}

/** What current versions have, assumed when the options cannot be tried (see `probeFeatures`). */
const CURRENT_FEATURES = { demuxTimeBase: 'demux', fpsMode: '-fps_mode:v' } as const;

/** Whether this ffmpeg can apply every treatment (see `MediaFeatures`); else none is applied. */
export function isSupported(tools: MediaTools): boolean {
  return tools.features.demuxTimeBase !== null && tools.features.fpsMode !== null;
}

/** The arguments that make ffmpeg time video frames as `mode` says, as this version spells them. */
export function fpsModeArgs(
  features: MediaFeatures,
  mode: 'passthrough' | 'vfr',
): readonly string[] {
  return [features.fpsMode ?? CURRENT_FEATURES.fpsMode, mode];
}

const RUN_TIMEOUT_MS = 15_000;

/**
 * Finds ffmpeg and ffprobe: `VIDEO_TOOL_FFMPEG_DIR`, then binaries bundled with the app
 * (`<resourcesDir>/bin`), then the PATH, then well-known install locations. Runs them once to read
 * the version, the codecs and encoders, so that a broken install counts as missing, and to try the options
 * that changed (see `MediaFeatures`). Resolves to `null` when either is missing or does not run.
 */
export async function loadMediaTools(
  resourcesDir: string | null,
  options: LoadMediaToolsOptions = {},
): Promise<MediaTools | null> {
  return loadMediaToolsIn(
    mediaToolSearchDirs({ envVar: ENV.ffmpegDir, resourcesDir }),
    resourcesDir === null ? null : bundledDir(resourcesDir),
    options,
  );
}

/**
 * As `loadMediaTools` does, looking in `dirs` only, in order. Tools found in `bundled`, the app's
 * own folder, are `bundled`.
 */
const isAborted = (signal: AbortSignal | undefined): boolean => signal?.aborted === true;

export async function loadMediaToolsIn(
  dirs: readonly string[],
  bundled: string | null = null,
  options: LoadMediaToolsOptions = {},
): Promise<MediaTools | null> {
  const { cacheFile, signal } = options;
  if (isAborted(signal)) {
    return null;
  }
  const ffmpeg = findExecutable('ffmpeg', dirs);
  const ffprobe = findExecutable('ffprobe', dirs);
  if (ffmpeg === null || ffprobe === null) {
    log.warn(`Not found: ${ffmpeg === null ? 'ffmpeg' : 'ffprobe'}. Searched ${dirs.join(', ')}`);
    return null;
  }
  // Only when both are the app's: VIDEO_TOOL_FFMPEG_DIR comes first, and one missing from the
  // app's folder is taken from the PATH. Those are updated the way they were installed.
  const isBundled =
    bundled !== null &&
    path.dirname(ffmpeg) === path.resolve(bundled) &&
    path.dirname(ffprobe) === path.resolve(bundled);

  const stamp = cacheFile === undefined ? null : await binaryStamp(ffmpeg, ffprobe, isBundled);
  if (cacheFile !== undefined && stamp !== null) {
    const cached = await readCache(cacheFile, stamp);
    if (cached !== null) {
      if (!isSupported(cached)) {
        log.warn(
          `ffmpeg ${cached.version} is too old: it lacks options exact cuts need.`,
          cached.features,
        );
      }
      return cached;
    }
  }
  if (isAborted(signal)) {
    return null;
  }

  try {
    const runOptions = { timeoutMs: RUN_TIMEOUT_MS, ...(signal ? { signal } : {}) };
    const [version, encoders, codecs, probeVersion, features] = await Promise.all([
      execTool(ffmpeg, ['-hide_banner', '-version'], runOptions),
      execTool(ffmpeg, ['-hide_banner', '-encoders'], runOptions),
      execTool(ffmpeg, ['-hide_banner', '-codecs'], runOptions),
      execTool(ffprobe, ['-hide_banner', '-version'], runOptions),
      probeFeatures(ffmpeg, signal),
    ]);
    const tools: MediaTools = {
      ffmpeg,
      ffprobe,
      version: parseVersion(version.stdout.toString('utf8')),
      ffprobeVersion: parseVersion(probeVersion.stdout.toString('utf8')),
      bundled: isBundled,
      encoders: parseEncoders(encoders.stdout.toString('utf8')),
      decodable: parseDecodable(codecs.stdout.toString('utf8')),
      features,
    };
    if (!isSupported(tools)) {
      log.warn(`ffmpeg ${tools.version} is too old: it lacks options exact cuts need.`, features);
    }
    if (cacheFile !== undefined && stamp !== null && !isAborted(signal)) {
      await writeCache(cacheFile, stamp, tools);
    }
    return tools;
  } catch (error) {
    if (!isAborted(signal)) {
      log.warn(`Cannot run ${ffmpeg} or ${ffprobe}:`, errorMessage(error));
    }
    return null;
  }
}

interface BinaryStamp {
  readonly ffmpeg: string;
  readonly ffmpegSize: number;
  readonly ffmpegMtimeMs: number;
  readonly ffprobe: string;
  readonly ffprobeSize: number;
  readonly ffprobeMtimeMs: number;
  readonly bundled: boolean;
}

interface CachedTools {
  readonly v: number;
  readonly stamp: BinaryStamp;
  readonly version: string;
  readonly ffprobeVersion: string;
  readonly encoders: readonly string[];
  readonly decodable: readonly string[];
  readonly features: MediaFeatures;
}

async function binaryStamp(
  ffmpeg: string,
  ffprobe: string,
  bundled: boolean,
): Promise<BinaryStamp | null> {
  try {
    const [ffmpegStats, ffprobeStats] = await Promise.all([stat(ffmpeg), stat(ffprobe)]);
    if (!ffmpegStats.isFile() || !ffprobeStats.isFile()) {
      return null;
    }
    return {
      ffmpeg,
      ffmpegSize: ffmpegStats.size,
      ffmpegMtimeMs: ffmpegStats.mtimeMs,
      ffprobe,
      ffprobeSize: ffprobeStats.size,
      ffprobeMtimeMs: ffprobeStats.mtimeMs,
      bundled,
    };
  } catch {
    return null;
  }
}

async function readCache(cacheFile: string, expected: BinaryStamp): Promise<MediaTools | null> {
  try {
    const raw = JSON.parse(await readFile(cacheFile, 'utf8')) as unknown;
    return parseCachedTools(raw, expected);
  } catch {
    return null;
  }
}

function parseCachedTools(raw: unknown, expected: BinaryStamp): MediaTools | null {
  if (typeof raw !== 'object' || raw === null) {
    return null;
  }
  const data = raw as Partial<CachedTools>;
  if (data.v !== CACHE_VERSION || !sameStamp(data.stamp, expected)) {
    return null;
  }
  if (
    typeof data.version !== 'string' ||
    typeof data.ffprobeVersion !== 'string' ||
    !isStringArray(data.encoders) ||
    !isStringArray(data.decodable) ||
    !isMediaFeatures(data.features)
  ) {
    return null;
  }
  return {
    ffmpeg: expected.ffmpeg,
    ffprobe: expected.ffprobe,
    version: data.version,
    ffprobeVersion: data.ffprobeVersion,
    bundled: expected.bundled,
    encoders: new Set(data.encoders),
    decodable: new Set(data.decodable),
    features: data.features,
  };
}

function sameStamp(candidate: unknown, expected: BinaryStamp): boolean {
  if (typeof candidate !== 'object' || candidate === null) {
    return false;
  }
  const stamp = candidate as Partial<BinaryStamp>;
  return (
    stamp.ffmpeg === expected.ffmpeg &&
    stamp.ffmpegSize === expected.ffmpegSize &&
    stamp.ffmpegMtimeMs === expected.ffmpegMtimeMs &&
    stamp.ffprobe === expected.ffprobe &&
    stamp.ffprobeSize === expected.ffprobeSize &&
    stamp.ffprobeMtimeMs === expected.ffprobeMtimeMs &&
    stamp.bundled === expected.bundled
  );
}

function isStringArray(value: unknown): value is readonly string[] {
  return Array.isArray(value) && value.every((entry) => typeof entry === 'string');
}

function isMediaFeatures(value: unknown): value is MediaFeatures {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const { demuxTimeBase, fpsMode } = value as Partial<MediaFeatures>;
  return (
    (demuxTimeBase === 'demux' || demuxTimeBase === '-1' || demuxTimeBase === null) &&
    (fpsMode === '-fps_mode:v' || fpsMode === '-vsync' || fpsMode === null)
  );
}

async function writeCache(cacheFile: string, stamp: BinaryStamp, tools: MediaTools): Promise<void> {
  const payload: CachedTools = {
    v: CACHE_VERSION,
    stamp,
    version: tools.version,
    ffprobeVersion: tools.ffprobeVersion,
    encoders: [...tools.encoders],
    decodable: [...tools.decodable],
    features: tools.features,
  };
  const tempFile = `${cacheFile}.${randomUUID()}.tmp`;
  try {
    await mkdir(path.dirname(cacheFile), { recursive: true });
    await writeFile(tempFile, JSON.stringify(payload), 'utf8');
    await rename(tempFile, cacheFile);
  } catch (error) {
    await rm(tempFile, { force: true }).catch(() => undefined);
    log.warn(`Cannot cache media tool info at ${cacheFile}:`, errorMessage(error));
  }
}

/** A tenth of a second of a tiny generated video, encoded for nothing: enough to try options on. */
const TRIAL_INPUT = ['-f', 'lavfi', '-i', 'color=s=16x16:r=10:d=0.1'];

/**
 * Tries the options of `MediaFeatures`, the current names first. A build that cannot run the trial
 * at all (without the lavfi device) cannot tell: it is taken for a current one.
 */
async function probeFeatures(ffmpeg: string, signal?: AbortSignal): Promise<MediaFeatures> {
  const accepts = (args: readonly string[]): Promise<boolean> =>
    execTool(
      ffmpeg,
      [
        ...['-hide_banner', '-nostdin', '-loglevel', 'error'],
        ...TRIAL_INPUT,
        ...args,
        ...['-f', 'null', '-'],
      ],
      { timeoutMs: RUN_TIMEOUT_MS, ...(signal ? { signal } : {}) },
    ).then(
      () => true,
      () => false,
    );
  /** The first spelling this ffmpeg accepts, tried in turn; `null` when none is. */
  const firstAccepted = async <T>(
    trials: readonly (readonly [T, readonly string[]])[],
  ): Promise<T | null> => {
    for (const [spelling, args] of trials) {
      if (isAborted(signal)) {
        return null;
      }
      if (await accepts(args)) {
        return spelling;
      }
    }
    return null;
  };
  const [runs, demuxTimeBase, fpsMode] = await Promise.all([
    accepts([]),
    firstAccepted([
      ['demux', ['-enc_time_base:v', 'demux']],
      ['-1', ['-enc_time_base:v', '-1']],
    ] as const),
    firstAccepted([
      ['-fps_mode:v', ['-fps_mode:v', 'passthrough']],
      ['-vsync', ['-vsync', 'passthrough']],
    ] as const),
  ]);
  if (!runs) {
    if (!isAborted(signal)) {
      log.warn(`Cannot try the options of ${ffmpeg}: taking it for a current version.`);
    }
    return CURRENT_FEATURES;
  }
  return { demuxTimeBase, fpsMode };
}

/** Where the app ships its own ffmpeg and ffprobe, if it does. */
function bundledDir(resourcesDir: string): string {
  return path.join(resourcesDir, 'bin');
}

/**
 * `ffmpeg version 7.1-full_build-www.gyan.dev Copyright…` → `7.1-full_build-www.gyan.dev`; the
 * same from `ffprobe version…`.
 */
export function parseVersion(output: string): string {
  const firstLine = output.split(/\r?\n/, 1)[0] ?? '';
  const version = /^(?:ffmpeg|ffprobe) version (\S+)/.exec(firstLine)?.[1] ?? firstLine.trim();
  return version === '' ? 'unknown' : version;
}

/**
 * Names of the codecs that can be decoded in the table of `ffmpeg -codecs`, whose rows look like
 * ` DEA.L. aac  AAC (Advanced Audio Coding)…`: `D` first.
 */
export function parseDecodable(output: string): ReadonlySet<string> {
  const names = new Set<string>();
  for (const line of output.split(/\r?\n/)) {
    const match = /^\s*D[E.][VASDT][I.][L.][S.]\s+(\S+)/.exec(line);
    if (match?.[1] !== undefined && match[1] !== '=') {
      names.add(match[1]);
    }
  }
  return names;
}

/** Names from the table of `ffmpeg -encoders`, whose rows look like ` V....D libx264  libx264 H.264…`. */
export function parseEncoders(output: string): ReadonlySet<string> {
  const names = new Set<string>();
  for (const line of output.split(/\r?\n/)) {
    const match = /^\s*[VAS][F.][S.][X.][B.][D.]\s+(\S+)/.exec(line);
    if (match?.[1] !== undefined && match[1] !== '=') {
      names.add(match[1]);
    }
  }
  return names;
}
