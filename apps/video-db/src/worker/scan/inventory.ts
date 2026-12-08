import { mapLimit } from '@sg/electron-kit/shared';
import { fdir } from 'fdir';
import { stat } from 'node:fs/promises';
import type { FileOnDisk } from '../library/files-repository';
import { isAmbiguousExtension } from '../library/formats';
import { extensionOf, isIgnoredDirectory, isVideoFile, toRelative } from '../library/paths';
import { isTransportStream } from './transport-stream';

/** Reading file attributes costs the drive a seek each: a few at a time is as fast as many. */
const STAT_CONCURRENCY = 16;

/** The folder is there and can be listed. */
export async function isDirectory(dir: string): Promise<boolean> {
  try {
    return (await stat(dir)).isDirectory();
  } catch {
    return false;
  }
}

/**
 * What tells the volume a folder is on from another: its device number (on Windows, the serial
 * number of the volume). `null` when the folder cannot be read.
 */
export async function volumeOf(dir: string): Promise<string | null> {
  try {
    return String((await stat(dir, { bigint: true })).dev);
  } catch {
    return null;
  }
}

/**
 * The video files below `root`, by path. Hidden and tool folders are not entered; a folder that
 * cannot be read is passed over. Rejects when `signal` aborts.
 */
export async function listVideoFiles(root: string, signal: AbortSignal): Promise<FileOnDisk[]> {
  const paths = await new fdir()
    .withFullPaths()
    .withAbortSignal(signal)
    .exclude((name) => isIgnoredDirectory(name))
    .filter((filePath, isDir) => !isDir && isVideoFile(filePath))
    .crawl(root)
    .withPromise();
  signal.throwIfAborted();
  const files = await mapLimit(paths, STAT_CONCURRENCY, async (filePath) => {
    signal.throwIfAborted();
    return statVideoFile(root, filePath);
  });
  return files
    .filter((file) => file !== null)
    .sort((a, b) => (a.relPath < b.relPath ? -1 : Number(a.relPath > b.relPath)));
}

/**
 * The file as the catalog lists it; `null` when it is gone since it was listed, is not a file, is
 * empty, or has a video extension that its content belies (see `isAmbiguousExtension`).
 */
async function statVideoFile(root: string, filePath: string): Promise<FileOnDisk | null> {
  try {
    // BigInt stats: Windows file ids do not fit in a double.
    const stats = await stat(filePath, { bigint: true });
    // An empty file holds no video: a download that never started, or a placeholder.
    if (!stats.isFile() || stats.size === 0n) {
      return null;
    }
    if (isAmbiguousExtension(extensionOf(filePath)) && !(await isTransportStream(filePath))) {
      return null;
    }
    return {
      relPath: toRelative(root, filePath),
      size: Number(stats.size),
      mtimeMs: Number(stats.mtimeMs),
      // FAT and exFAT volumes have no stable file id.
      fileId: stats.ino > 0n ? `${String(stats.dev)}:${String(stats.ino)}` : null,
    };
  } catch {
    return null;
  }
}
