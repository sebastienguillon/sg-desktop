import { errorMessage, mapLimit } from '@sg/electron-kit/shared';
import type {
  ScanCounts,
  ScanHold,
  ScanOutcome,
  ScanPhase,
  ScanProblem,
  ScanProgress,
  ScanReport,
} from '@shared/model';
import { MAX_SCAN_PROBLEMS, NO_COUNTS } from '@shared/model';
import { access } from 'node:fs/promises';
import type { Content, FileOnDisk, FileRecord, FilesRepository } from '../library/files-repository';
import { commonTail, toAbsolute } from '../library/paths';
import type { RootRecord, RootsRepository } from '../library/roots-repository';
import { FfmpegUnavailableError, renderFrame } from '../probe/frame';
import type { MediaTools } from '../probe/media-tools';
import { locateMediaTools } from '../probe/media-tools';
import type { MediaInfo } from '../probe/probe';
import { probe, ProbeUnavailableError } from '../probe/probe';
import { isDirectory, listVideoFiles, volumeOf } from './inventory';
import { signatureOf } from './signature';

/**
 * Two dates of one file may differ by this much and still be the same: FAT and exFAT volumes keep
 * them to 2 seconds, and a copy to such a volume rounds them.
 */
const TIME_TOLERANCE_MS = 2_000;

/** Below this many files known on disk, a folder that lost most of them is not worth a question. */
const HOLD_MIN_KNOWN = 20;

/** How many file signatures are read concurrently during a scan. */
const SIGNATURE_CONCURRENCY = 4;

/** How many read files are committed in a single SQLite transaction. */
const WRITE_BATCH_SIZE = 32;

/** What a scan reads of the disk. Tests replace parts of it. */
export interface Disk {
  readonly isDirectory: (dir: string) => Promise<boolean>;
  readonly volumeOf: (dir: string) => Promise<string | null>;
  readonly listVideoFiles: (root: string, signal: AbortSignal) => Promise<FileOnDisk[]>;
  readonly signatureOf: (filePath: string, size: number) => Promise<string>;
  readonly exists: (filePath: string) => Promise<boolean>;
  /** The running time and picture size of a file; rejects when they cannot be read. */
  readonly probe: (filePath: string, signal: AbortSignal) => Promise<MediaInfo>;
  /** A frame of a video file as a JPEG, when the user asks for one; rejects when none is read. */
  readonly frame: (
    filePath: string,
    durationMs: number | null,
    signal?: AbortSignal,
  ) => Promise<Uint8Array>;
}

export const DISK: Disk = {
  isDirectory,
  volumeOf,
  listVideoFiles,
  signatureOf,
  probe,
  frame: (filePath, durationMs, signal) => renderFrame(filePath, durationMs, undefined, signal),
  exists: async (filePath) => {
    try {
      await access(filePath);
      return true;
    } catch {
      return false;
    }
  },
};

/**
 * The real disk, looking for ffmpeg and ffprobe under `resourcesDir` first when given. Caches
 * located tool paths once found so large scans do not re-stat PATH on every file, and re-checks
 * if a tool is missing or disappears.
 */
export function diskFor(resourcesDir: string | null): Disk {
  let cached: MediaTools | null = null;
  const tool = (kind: keyof MediaTools): string | null => {
    if (cached?.[kind] === undefined || cached[kind] === null) {
      cached = locateMediaTools(resourcesDir);
    }
    return cached[kind];
  };
  return {
    ...DISK,
    probe: async (filePath, signal) => {
      try {
        return await probe(filePath, signal, tool('ffprobe'));
      } catch (error) {
        if (error instanceof ProbeUnavailableError) {
          cached = null;
        }
        throw error;
      }
    },
    frame: async (filePath, durationMs, signal) => {
      try {
        return await renderFrame(filePath, durationMs, tool('ffmpeg'), signal);
      } catch (error) {
        if (error instanceof FfmpegUnavailableError) {
          cached = null;
        }
        throw error;
      }
    },
  };
}

export interface ScanContext {
  readonly files: FilesRepository;
  readonly roots: RootsRepository;
  readonly disk: Disk;
  readonly now: () => number;
  readonly onProgress: (progress: ScanProgress) => void;
}

export interface ScanRequest {
  /** Apply a scan that would otherwise be held: the user confirmed it. */
  readonly force: boolean;
  /** Aborting stops the scan; what it read so far is kept. */
  readonly signal: AbortSignal;
}

/** The folder is not there: its drive is unplugged, or it was renamed. Nothing was changed. */
export class RootUnreachableError extends Error {
  override readonly name = 'RootUnreachableError';

  constructor(root: string) {
    super(`Cannot reach the folder: ${root}. Its drive may be unplugged.`);
  }
}

/**
 * Scans one folder: lists its video files, and brings the catalog in line with them.
 *
 * - A file where it was, with the size and date it had, is not opened.
 * - A file at a new path is recognized when it is a known file, renamed or moved: at once by its
 *   file id on the same volume, otherwise by its signature, which reads 128 KiB of it. It keeps its
 *   catalog entry.
 * - A file that is no longer found is marked missing and stays in the catalog. Unless another
 *   copy of it is on disk: that copy carries on for it.
 * - A file that cannot be read is listed as such; the scan goes on.
 *
 * The scan writes nothing, and says why (`hold`), when the folder is on another disk than before or
 * lost most of its files: the disk may be the wrong one, or failing. `force` applies it anyway.
 *
 * Throws `RootUnreachableError`, changing nothing, when the folder is not there.
 */
export async function scan(
  context: ScanContext,
  root: RootRecord,
  { force, signal }: ScanRequest,
): Promise<ScanReport> {
  const { files, roots, disk, now } = context;
  const startedAt = now();
  const problems: ScanProblem[] = [];
  const progress = (phase: ScanPhase, done = 0, total = 0): void => {
    context.onProgress({ rootId: root.id, phase, done, total });
  };
  const report = (outcome: ScanOutcome, hold: ScanHold | null, counts: ScanCounts): ScanReport => {
    const result: ScanReport = {
      rootId: root.id,
      startedAt,
      finishedAt: now(),
      outcome,
      hold,
      counts,
      problems: problems.slice(0, MAX_SCAN_PROBLEMS),
    };
    roots.addScan(result);
    return result;
  };

  progress('listing');
  if (!(await disk.isDirectory(root.path))) {
    throw new RootUnreachableError(root.path);
  }
  const volume = await disk.volumeOf(root.path);
  let onDisk: FileOnDisk[];
  try {
    onDisk = await disk.listVideoFiles(root.path, signal);
  } catch (error) {
    if (signal.aborted) {
      return report('canceled', null, NO_COUNTS);
    }
    throw error;
  }

  // 1 and 2: what needs no look at the content.
  const { known, byPath, unchanged, returned, movedById, unread, vanished, candidates } = compare(
    files,
    root.id,
    onDisk,
  );

  // 3. Is this the folder that was scanned before? Nothing has been written yet.
  const presentBefore = known.filter((row) => row.missingSince === null).length;
  const lost = vanished.filter((row) => !candidates.isTaken(row.id));
  const newPaths = unread.filter((file) => !byPath.has(file.relPath)).length;
  const hold = force ? null : holdFor({ root, volume, presentBefore, lost: lost.length, newPaths });
  if (hold !== null) {
    return report('held', hold, {
      ...NO_COUNTS,
      found: onDisk.length,
      unchanged: unchanged.length,
      returned: returned.length,
      moved: movedById.length,
      // At most: reading the new files may show some of them to be the lost ones, moved.
      added: newPaths,
      changed: unread.length - newPaths,
      missing: lost.length,
    });
  }

  // 4. Apply what needs no reading, in one transaction.
  const counts: { -readonly [K in keyof ScanCounts]: ScanCounts[K] } = {
    ...NO_COUNTS,
    found: onDisk.length,
    unchanged: unchanged.length,
  };
  files.transaction(() => {
    for (const { row, file } of unchanged) {
      // After a move to another disk, paths are the same and file ids are not.
      if (row.fileId !== file.fileId) {
        files.setSeen(row.id, file);
      }
    }
    for (const { row, file } of returned) {
      files.setSeen(row.id, file);
      counts.returned++;
    }
    for (const { row, file } of movedById) {
      files.relocate(row.id, root.id, file);
      counts.moved++;
    }
  });

  // 5. Read the rest in bounded batches: hash concurrently, commit each batch in one transaction.
  const reachable = new Map<number, Promise<boolean>>();
  /** A file of another folder, with that content, that is no longer where the catalog has it. */
  const movedFromOtherRoot = async (twins: readonly FileRecord[]): Promise<FileRecord | null> => {
    for (const twin of twins) {
      const other = twin.rootId === root.id ? undefined : roots.get(twin.rootId);
      if (other === undefined || twin.missingSince !== null) {
        continue;
      }
      let online = reachable.get(other.id);
      if (online === undefined) {
        online = disk.isDirectory(other.path);
        reachable.set(other.id, online);
      }
      // An unplugged folder says nothing of its files: the twin counts as still there.
      if ((await online) && !(await disk.exists(toAbsolute(other.path, twin.relPath)))) {
        return twin;
      }
    }
    return null;
  };

  const isAborted = (): boolean => signal.aborted;
  let canceled = false;
  let reported = 0;
  const readFile = async (
    file: FileOnDisk,
  ): Promise<{ readonly file: FileOnDisk; readonly content: Content } | null> => {
    if (isAborted()) {
      return null;
    }
    progress('reading', reported++, unread.length);
    const content = await read(disk, toAbsolute(root.path, file.relPath), file.size);
    return { file, content };
  };
  for (let start = 0; start < unread.length; start += WRITE_BATCH_SIZE) {
    if (isAborted()) {
      canceled = true;
      break;
    }
    const batch = unread.slice(start, start + WRITE_BATCH_SIZE);
    const readBatch = await mapLimit(batch, SIGNATURE_CONCURRENCY, readFile);

    const completed = readBatch.filter(
      (entry): entry is { readonly file: FileOnDisk; readonly content: Content } => entry !== null,
    );
    // Resolve any cross-root move checks before entering the synchronous SQLite transaction.
    const movedElsewhere = new Map<FileOnDisk, FileRecord | null>();
    for (const { file, content } of completed) {
      if (content.signature === null || byPath.has(file.relPath)) {
        continue;
      }
      const otherRootTwins = files
        .bySignature(file.size, content.signature)
        .filter((twin) => twin.rootId !== root.id && twin.missingSince === null);
      if (otherRootTwins.length > 0) {
        movedElsewhere.set(file, await movedFromOtherRoot(otherRootTwins));
      }
    }

    const claimedOtherRoot = new Set<number>();
    files.transaction(() => {
      for (const { file, content } of completed) {
        const row = byPath.get(file.relPath);
        if (content.signature === null) {
          problems.push({ path: file.relPath, message: content.readError });
          counts.unreadable++;
          // A known file keeps the signature it had: the next scan reads it again.
          if (row === undefined) {
            files.insert(root.id, file, content, now());
            counts.added++;
          }
          continue;
        }
        if (row !== undefined) {
          if (row.signature === content.signature && row.size === file.size) {
            // Only its date changed.
            files.setSeen(row.id, file);
            counts[row.missingSince === null ? 'unchanged' : 'returned']++;
          } else {
            // Other content at the same path: the entry stays with the path.
            files.setContent(row.id, file, content);
            counts.changed++;
          }
          continue;
        }
        const twins = files.bySignature(file.size, content.signature);
        const candidateOther = movedElsewhere.get(file) ?? null;
        const otherMoved =
          candidateOther !== null && !claimedOtherRoot.has(candidateOther.id)
            ? candidateOther
            : null;
        const moved = candidates.takeBySignature(file, content.signature) ?? otherMoved;
        if (moved !== null) {
          if (moved === otherMoved) {
            claimedOtherRoot.add(moved.id);
          }
          files.relocate(moved.id, root.id, file);
          counts.moved++;
          continue;
        }
        if (twins.some((twin) => twin.missingSince === null)) {
          counts.duplicates++;
        }
        files.insert(root.id, file, content, now());
        counts.added++;
      }
    });

    if (isAborted() || completed.length < batch.length) {
      canceled = true;
      break;
    }
  }
  if (canceled) {
    // Files not found are left as they were: the scan did not see everything.
    return report('canceled', null, counts);
  }

  // 6. What was on disk and is not, and was not found elsewhere, committed in one transaction.
  progress('saving');
  files.transaction(() => {
    for (const row of vanished) {
      if (candidates.isTaken(row.id)) {
        continue;
      }
      const copy =
        row.signature === null
          ? undefined
          : files
              .bySignature(row.size, row.signature)
              .find((twin) => twin.id !== row.id && twin.missingSince === null);
      if (copy === undefined) {
        files.setMissing(row.id, now());
        counts.missing++;
      } else {
        // The same content is in the catalog at another path: the file was moved there, or was a
        // copy that went. Either way that entry carries on for this one.
        files.handOver(row.id, copy.id);
        counts.moved++;
      }
    }
    roots.setVolume(root.id, volume);
  });
  return report('done', null, counts);
}

/** What changed in a folder since its last scan, as its listing tells it (see `survey`). */
export interface SurveyCounts {
  readonly added: number;
  readonly changed: number;
  readonly moved: number;
  readonly gone: number;
  readonly returned: number;
}

/**
 * Lists `root` and tells what changed since its last scan, by the names, sizes, dates and file ids
 * of its files alone: no file is opened and nothing is written. A file that only its content tells
 * as moved counts as one added and one gone. Resolves with `null` when the folder is not there.
 */
export async function survey(
  context: { readonly files: FilesRepository; readonly disk: Disk },
  root: RootRecord,
  signal: AbortSignal,
): Promise<SurveyCounts | null> {
  const { files, disk } = context;
  if (!(await disk.isDirectory(root.path))) {
    return null;
  }
  const onDisk = await disk.listVideoFiles(root.path, signal);
  const { byPath, returned, movedById, unread, vanished, candidates } = compare(
    files,
    root.id,
    onDisk,
  );
  let added = 0;
  let changed = 0;
  for (const file of unread) {
    const row = byPath.get(file.relPath);
    if (row === undefined) {
      added++;
    } else if (row.size !== file.size || !sameTime(row.mtimeMs, file.mtimeMs)) {
      changed++;
    }
    // Otherwise a file that could not be read at the last scan, as it was then.
  }
  return {
    added,
    changed,
    moved: movedById.length,
    gone: vanished.filter((row) => !candidates.isTaken(row.id)).length,
    returned: returned.length,
  };
}

interface Pair {
  readonly row: FileRecord;
  readonly file: FileOnDisk;
}

/** The files on disk against what the catalog knows of the folder, short of their content. */
interface Comparison {
  readonly known: readonly FileRecord[];
  readonly byPath: ReadonlyMap<string, FileRecord>;
  /** Where they were, with the size and date they had: not to be opened. */
  readonly unchanged: readonly Pair[];
  /** Missing files found again where they were, as they were. */
  readonly returned: readonly Pair[];
  /** Renamed or moved within the volume: same file id, size and date. Not to be opened either. */
  readonly movedById: readonly Pair[];
  /** What only their content tells: new paths, and paths whose file changed. */
  readonly unread: readonly FileOnDisk[];
  /** On disk at the last scan, and no longer at their path. */
  readonly vanished: readonly FileRecord[];
  /** What a file at a new path may be, moved; those taken by `movedById` are marked so. */
  readonly candidates: Candidates;
}

function compare(
  files: FilesRepository,
  rootId: number,
  onDisk: readonly FileOnDisk[],
): Comparison {
  const known = files.byRoot(rootId);
  const byPath = new Map(known.map((row) => [row.relPath, row]));
  const paths = new Set(onDisk.map((file) => file.relPath));

  // 1. Where they were, as they were.
  const unchanged: Pair[] = [];
  const returned: Pair[] = [];
  const toRead: FileOnDisk[] = [];
  for (const file of onDisk) {
    const row = byPath.get(file.relPath);
    if (
      row !== undefined &&
      row.signature !== null &&
      row.size === file.size &&
      sameTime(row.mtimeMs, file.mtimeMs)
    ) {
      (row.missingSince === null ? unchanged : returned).push({ row, file });
    } else {
      toRead.push(file);
    }
  }
  const absent = known.filter((row) => !paths.has(row.relPath));
  const vanished = absent.filter((row) => row.missingSince === null);
  // A file at a new path may be one of these, moved: the files of this folder that are not where
  // they were, and the missing files of the other folders.
  const candidates = new Candidates([...absent, ...files.missingElsewhere(rootId)]);

  // 2. Files moved within the volume: same file id, size and date.
  const movedById: Pair[] = [];
  const unread: FileOnDisk[] = [];
  for (const file of toRead) {
    const row = byPath.has(file.relPath) ? null : candidates.takeByFileId(file);
    if (row === null) {
      unread.push(file);
    } else {
      movedById.push({ row, file });
    }
  }
  return { known, byPath, unchanged, returned, movedById, unread, vanished, candidates };
}

function holdFor(facts: {
  readonly root: RootRecord;
  readonly volume: string | null;
  readonly presentBefore: number;
  readonly lost: number;
  readonly newPaths: number;
}): ScanHold | null {
  const { root, volume, presentBefore, lost, newPaths } = facts;
  if (presentBefore === 0) {
    return null;
  }
  if (root.volume !== null && volume !== null && root.volume !== volume) {
    return 'other-volume';
  }
  // New files may be the lost ones, moved from another disk: only the rest is a loss for sure.
  return presentBefore >= HOLD_MIN_KNOWN && lost - newPaths > presentBefore / 2
    ? 'mostly-missing'
    : null;
}

async function read(disk: Disk, filePath: string, size: number): Promise<Content> {
  try {
    return { signature: await disk.signatureOf(filePath, size), readError: null };
  } catch (error) {
    return { signature: null, readError: errorMessage(error) };
  }
}

function sameTime(a: number, b: number): boolean {
  return Math.abs(a - b) <= TIME_TOLERANCE_MS;
}

/**
 * The known files that are not where the catalog has them: a file found at a new path may be one
 * of them. Each is given to one file at most.
 */
class Candidates {
  private readonly byFileId = new Map<string, FileRecord[]>();
  private readonly byContent = new Map<string, FileRecord[]>();
  private readonly taken = new Set<number>();

  constructor(rows: readonly FileRecord[]) {
    for (const row of rows) {
      if (row.fileId !== null) {
        push(this.byFileId, row.fileId, row);
      }
      if (row.signature !== null) {
        push(this.byContent, contentKey(row.size, row.signature), row);
      }
    }
  }

  isTaken(id: number): boolean {
    return this.taken.has(id);
  }

  /** The known file that `file` is for sure, moved within its volume: same file id, size and date. */
  takeByFileId(file: FileOnDisk): FileRecord | null {
    const rows = file.fileId === null ? undefined : this.byFileId.get(file.fileId);
    const row = rows?.find(
      (candidate) =>
        !this.taken.has(candidate.id) &&
        candidate.size === file.size &&
        sameTime(candidate.mtimeMs, file.mtimeMs),
    );
    return this.take(row);
  }

  /** The known file with that content; of several, the one whose path ends most like `file`'s. */
  takeBySignature(file: FileOnDisk, signature: string): FileRecord | null {
    const rows = (this.byContent.get(contentKey(file.size, signature)) ?? []).filter(
      (candidate) => !this.taken.has(candidate.id),
    );
    let best: FileRecord | undefined;
    let bestTail = -1;
    for (const row of rows) {
      const tail = commonTail(row.relPath, file.relPath);
      if (tail > bestTail) {
        best = row;
        bestTail = tail;
      }
    }
    return this.take(best);
  }

  private take(row: FileRecord | undefined): FileRecord | null {
    if (row === undefined) {
      return null;
    }
    this.taken.add(row.id);
    return row;
  }
}

function contentKey(size: number, signature: string): string {
  return `${size}/${signature}`;
}

function push<K, V>(map: Map<K, V[]>, key: K, value: V): void {
  const list = map.get(key);
  if (list === undefined) {
    map.set(key, [value]);
  } else {
    list.push(value);
  }
}
