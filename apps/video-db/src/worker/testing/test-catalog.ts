import type { FileSummary, ScanProgress, ScanReport } from '@shared/model';
import { mkdirSync, renameSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Db } from '../database/database';
import { openDatabase } from '../database/database';
import type { FileRecord } from '../library/files-repository';
import { FilesRepository } from '../library/files-repository';
import { toAbsolute } from '../library/paths';
import type { RootRecord } from '../library/roots-repository';
import { RootsRepository } from '../library/roots-repository';
import type { Disk } from '../scan/scanner';
import { DISK, scan } from '../scan/scanner';
import { makeTempDir, removeTempDir } from './temp-dir';

/** A catalog in memory over real folders in the temporary directory. */
export interface TestCatalog {
  readonly db: Db;
  readonly files: FilesRepository;
  readonly roots: RootsRepository;
  /** The folder that holds every listed folder of the test. */
  readonly dir: string;
  /** The first listed folder: `<dir>/films`. */
  readonly root: RootRecord;
  /** The disk as scans read it: replace a member to simulate a failure. */
  readonly disk: { -readonly [K in keyof Disk]: Disk[K] };
  /** What every scan reported of its progress. */
  readonly progress: ScanProgress[];
  /** Makes `<dir>/<name>` and lists it. */
  readonly addRoot: (name: string) => RootRecord;
  /**
   * Writes a file below `root` (`relPath` uses `/`). Its content is `content`, padded to 1 KiB:
   * files with different content have different signatures and the same size.
   */
  readonly write: (relPath: string, content?: string, root?: RootRecord) => void;
  readonly move: (from: string, to: string, roots?: { from?: RootRecord; to?: RootRecord }) => void;
  readonly remove: (relPath: string, root?: RootRecord) => void;
  /** Sets the modification date of a file, in seconds since 1970. */
  readonly touch: (relPath: string, seconds: number, root?: RootRecord) => void;
  readonly scan: (options?: {
    readonly root?: RootRecord;
    readonly force?: boolean;
    readonly signal?: AbortSignal;
  }) => Promise<ScanReport>;
  /** The files of a folder as the catalog has them, by path. */
  readonly records: (root?: RootRecord) => FileRecord[];
  readonly record: (relPath: string, root?: RootRecord) => FileRecord | undefined;
  readonly summaries: (root?: RootRecord) => FileSummary[];
  /** Closes the database and deletes the folders. */
  readonly dispose: () => void;
}

export function createTestCatalog(): TestCatalog {
  const dir = makeTempDir('scan');
  const db = openDatabase(':memory:');
  const files = new FilesRepository(db);
  const roots = new RootsRepository(db);
  const disk = { ...DISK };
  const progress: ScanProgress[] = [];
  let removed = 0;

  const addRoot = (name: string): RootRecord => {
    const folder = path.join(dir, name);
    mkdirSync(folder, { recursive: true });
    return roots.insert(folder, 'films', Date.now());
  };
  const root = addRoot('films');
  /** The root as it is stored now: a scan may have recorded its volume. */
  const current = (given: RootRecord): RootRecord => roots.get(given.id) ?? given;
  const records = (given = root): FileRecord[] =>
    files.byRoot(given.id).sort((a, b) => a.relPath.localeCompare(b.relPath));

  return {
    db,
    files,
    roots,
    dir,
    root,
    disk,
    progress,
    addRoot,
    write: (relPath, content = relPath, given = root) => {
      const target = toAbsolute(given.path, relPath);
      mkdirSync(path.dirname(target), { recursive: true });
      writeFileSync(target, content.padEnd(1024, '.'));
    },
    move: (from, to, { from: source = root, to: destination = root } = {}) => {
      const target = toAbsolute(destination.path, to);
      mkdirSync(path.dirname(target), { recursive: true });
      renameSync(toAbsolute(source.path, from), target);
    },
    remove: (relPath, given = root) => {
      const target = toAbsolute(given.path, relPath);
      // On Windows, a background scanner can leave a newly unlinked file visible in readdir as
      // delete-pending. Moving it outside the root first makes removal immediate to the next scan.
      const trash = path.join(dir, '.removed');
      mkdirSync(trash, { recursive: true });
      const parked = path.join(trash, `${++removed}-${path.basename(target)}`);
      renameSync(target, parked);
      try {
        rmSync(parked, { force: true });
      } catch {
        // Cleaned up when the temporary directory is disposed.
      }
    },
    touch: (relPath, seconds, given = root) => {
      utimesSync(toAbsolute(given.path, relPath), seconds, seconds);
    },
    scan: ({ root: given = root, force = false, signal = new AbortController().signal } = {}) =>
      scan(
        {
          files,
          roots,
          disk,
          now: Date.now,
          onProgress: (step) => {
            progress.push(step);
          },
        },
        current(given),
        { force, signal },
      ),
    records,
    record: (relPath, given = root) => records(given).find((file) => file.relPath === relPath),
    summaries: (given = root) =>
      files
        .summaries(records(given).map((file) => file.id))
        .sort((a, b) => a.name.localeCompare(b.name)),
    dispose: () => {
      db.close();
      removeTempDir(dir);
    },
  };
}
