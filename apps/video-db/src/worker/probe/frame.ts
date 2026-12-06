import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';

/** ffmpeg is not on this computer: no frame can be taken until it is. */
export class FfmpegUnavailableError extends Error {
  override readonly name = 'FfmpegUnavailableError';

  constructor() {
    super('ffmpeg was not found on this computer. Install FFmpeg to see frames of your files.');
  }
}

/** The frame fits in this, its shape kept: twice the width it is shown at, for sharp screens. */
const WIDTH = 640;
const HEIGHT = 360;
/** A file is given up on past this delay: a damaged one may keep ffmpeg busy for ever. */
const TIMEOUT_MS = 30_000;
/** How far into the video the frame is taken: past black openings and titles. */
const INTO = 0.1;

/** Disc images hold a file system, not a stream that ffmpeg reads. */
const NO_FRAME = new Set(['iso']);

/**
 * Where ffmpeg is: next to the packaged app when it ships with one (see resources/bin/README.md),
 * else wherever the system finds `ffmpeg`.
 */
export function locateFfmpeg(): string {
  const name = process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg';
  // Only Electron knows `resourcesPath`: not there when tests run this as plain Node.
  const { resourcesPath } = process as { readonly resourcesPath?: string };
  const bundled = resourcesPath === undefined ? null : path.join(resourcesPath, 'bin', name);
  return bundled !== null && existsSync(bundled) ? bundled : 'ffmpeg';
}

/**
 * A frame of a video file as a JPEG, a tenth of the way into it (`durationMs`), or its first one
 * when that cannot be read or the length is not known. ffmpeg opens the file for reading alone,
 * and writes the picture to the app, not to disk. Throws `FfmpegUnavailableError` when ffmpeg is
 * not there, and any other error when no frame can be read.
 */
export async function renderFrame(
  filePath: string,
  durationMs: number | null,
  executable = locateFfmpeg(),
): Promise<Uint8Array> {
  if (NO_FRAME.has(path.extname(filePath).slice(1).toLowerCase())) {
    throw new Error('A disc image holds no frame that can be read.');
  }
  const seconds = durationMs !== null && durationMs > 0 ? (durationMs / 1000) * INTO : 0;
  try {
    return await grab(executable, filePath, seconds);
  } catch (error) {
    if (error instanceof FfmpegUnavailableError || seconds === 0) {
      throw error;
    }
    return grab(executable, filePath, 0);
  }
}

function grab(executable: string, filePath: string, seconds: number): Promise<Uint8Array> {
  const args = [
    ...['-hide_banner', '-nostdin', '-loglevel', 'error'],
    // Seeking before the input jumps to the nearest key frame: fast, on any size of file.
    ...['-ss', seconds.toFixed(3), '-i', filePath],
    // `V`: a video stream that is not cover art. ffmpeg turns frames as the file says.
    ...['-map', '0:V:0', '-frames:v', '1', '-an', '-sn', '-dn'],
    // Square pixels first, so that an anamorphic video keeps its shape.
    ...['-vf', `scale=iw*sar:ih,scale=${WIDTH}:${HEIGHT}:force_original_aspect_ratio=decrease`],
    ...['-f', 'image2pipe', '-c:v', 'mjpeg', '-q:v', '4', 'pipe:1'],
  ];
  return new Promise((resolve, reject) => {
    // Arguments go straight to the executable, never through a shell: no path needs escaping.
    execFile(
      executable,
      args,
      { windowsHide: true, timeout: TIMEOUT_MS, maxBuffer: 8 * 1024 * 1024, encoding: 'buffer' },
      (error, stdout, stderr) => {
        if (error === null && stdout.length > 0) {
          resolve(new Uint8Array(stdout));
        } else if ((error as NodeJS.ErrnoException | null)?.code === 'ENOENT') {
          reject(new FfmpegUnavailableError());
        } else {
          // What ffmpeg said is for the log; the user is told what it means.
          const said = stderr.toString('utf8').trim().split(/\r?\n/).at(-1) ?? error?.message;
          reject(new Error('No frame of this file could be read.', { cause: said }));
        }
      },
    );
  });
}
