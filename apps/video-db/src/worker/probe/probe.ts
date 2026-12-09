import { execFile } from 'node:child_process';
import path from 'node:path';
import { locateMediaTools } from './media-tools';

/** What ffprobe says of a video file; each value `null` when it could not tell. */
export interface MediaInfo {
  readonly durationMs: number | null;
  readonly width: number | null;
  readonly height: number | null;
  readonly videoCodec: string | null;
}

export const NO_MEDIA_INFO: MediaInfo = {
  durationMs: null,
  width: null,
  height: null,
  videoCodec: null,
};

/** ffprobe is not on this computer: nothing can be read until it is. */
export class ProbeUnavailableError extends Error {
  override readonly name = 'ProbeUnavailableError';

  constructor() {
    super('ffprobe was not found on this computer.');
  }
}

/** A transient failure (timeout or temporary OS lock): retry on the next scan. */
export class ProbeTransientError extends Error {
  override readonly name = 'ProbeTransientError';
}

const TRANSIENT_CODES = new Set(['EACCES', 'EBUSY', 'EMFILE', 'ENFILE', 'ETIMEDOUT', 'EAGAIN']);

/** A file is given up on past this delay: a damaged one may keep ffprobe busy for ever. */
const TIMEOUT_MS = 30_000;

/** Disc images hold a file system, not a stream that ffprobe reads. */
const NOT_PROBED = new Set(['iso']);

/**
 * Reads the running time, the picture size and the video codec of a file with ffprobe, which opens
 * the file for reading alone. Throws `ProbeUnavailableError` when ffprobe is not there, and any
 * other error when the file cannot be read as a video.
 */
export async function probe(
  filePath: string,
  signal: AbortSignal,
  executable: string | null = locateMediaTools(null).ffprobe,
): Promise<MediaInfo> {
  if (NOT_PROBED.has(path.extname(filePath).slice(1).toLowerCase())) {
    return NO_MEDIA_INFO;
  }
  if (executable === null) {
    throw new ProbeUnavailableError();
  }
  const args = [
    '-v',
    'error',
    '-print_format',
    'json',
    '-show_entries',
    'format=duration:stream=codec_type,codec_name,width,height,duration:stream_disposition=attached_pic',
    filePath,
  ];
  const output = await new Promise<string>((resolve, reject) => {
    // Arguments go straight to the executable, never through a shell: no path needs escaping.
    execFile(
      executable,
      args,
      { windowsHide: true, timeout: TIMEOUT_MS, maxBuffer: 4 * 1024 * 1024, signal },
      (error, stdout) => {
        if (error === null) {
          resolve(stdout);
          return;
        }
        const code = (error as NodeJS.ErrnoException).code;
        if (code === 'ENOENT') {
          reject(new ProbeUnavailableError());
        } else if (error.killed === true || (code !== undefined && TRANSIENT_CODES.has(code))) {
          reject(new ProbeTransientError(error.message, { cause: error }));
        } else {
          reject(new Error(error.message, { cause: error }));
        }
      },
    );
  });
  return readProbe(output);
}

interface ProbeStream {
  readonly codec_type?: unknown;
  readonly codec_name?: unknown;
  readonly width?: unknown;
  readonly height?: unknown;
  readonly duration?: unknown;
  readonly disposition?: { readonly attached_pic?: unknown };
}

/** What the JSON that ffprobe prints says. Throws when it is not JSON. */
export function readProbe(output: string): MediaInfo {
  const parsed = JSON.parse(output) as {
    readonly format?: { readonly duration?: unknown };
    readonly streams?: unknown;
  };
  const streams = Array.isArray(parsed.streams) ? (parsed.streams as ProbeStream[]) : [];
  // Cover art is a video stream too (`disposition.attached_pic === 1`): pick the first real video.
  const video = streams.find(
    (stream) => stream.codec_type === 'video' && stream.disposition?.attached_pic !== 1,
  );
  const seconds = positive(parsed.format?.duration) ?? positive(video?.duration);
  return {
    durationMs: seconds === null ? null : Math.round(seconds * 1000),
    width: positive(video?.width),
    height: positive(video?.height),
    videoCodec: typeof video?.codec_name === 'string' ? video.codec_name : null,
  };
}

function positive(value: unknown): number | null {
  const number = typeof value === 'string' ? Number(value) : value;
  return typeof number === 'number' && Number.isFinite(number) && number > 0 ? number : null;
}
