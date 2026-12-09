import type { FileState, FileSummary } from '@shared/model';
import type { Db } from '../database/database';
import { jsonIds } from '../database/database';
import type { MediaInfo } from '../probe/probe';
import { episodeLabel } from '../series/shows-repository';
import { splitRelative } from './paths';

/** A file as the catalog stores it. */
export interface FileRecord {
  readonly id: number;
  readonly rootId: number;
  /** Below the root, `/`-separated, as found on disk. */
  readonly relPath: string;
  readonly size: number;
  readonly mtimeMs: number;
  /** `<device>:<inode>`; `null` where the file system has none. */
  readonly fileId: string | null;
  /** `null`: its content could not be read. */
  readonly signature: string | null;
  readonly missingSince: number | null;
}

/** What a scan knows of a file on disk when it writes it down. */
export interface FileOnDisk {
  readonly relPath: string;
  readonly size: number;
  readonly mtimeMs: number;
  readonly fileId: string | null;
}

/** The content read from a file: its signature, or why there is none. */
export type Content =
  | { readonly signature: string; readonly readError: null }
  | { readonly signature: null; readonly readError: string };

interface SummaryRow {
  readonly id: number;
  readonly rootId: number;
  readonly dir: string;
  readonly name: string;
  readonly ext: string;
  readonly size: number;
  readonly mtimeMs: number;
  readonly missing: number;
  readonly unreadable: number;
  readonly duplicate: number;
  readonly durationMs: number | null;
  readonly width: number | null;
  readonly height: number | null;
  readonly titleId: number | null;
  readonly titleName: string | null;
  readonly titleKind: 'film' | 'show' | 'episode' | null;
  readonly season: number | null;
  readonly number: number | null;
  readonly aired: string | null;
  readonly showId: number | null;
  readonly showName: string | null;
  readonly signature: string | null;
}

const RECORD_COLUMNS = `
  id, root_id AS rootId, rel_path AS relPath, size, mtime_ms AS mtimeMs, file_id AS fileId,
  signature, missing_since AS missingSince`;

function prepareStatements(db: Db) {
  return {
    get: db.prepare<[number], FileRecord>(`SELECT ${RECORD_COLUMNS} FROM files WHERE id = ?`),
    byRoot: db.prepare<[number], FileRecord>(
      `SELECT ${RECORD_COLUMNS} FROM files WHERE root_id = ?`,
    ),
    missingElsewhere: db.prepare<[number], FileRecord>(
      `SELECT ${RECORD_COLUMNS} FROM files WHERE missing_since IS NOT NULL AND root_id <> ?`,
    ),
    bySignature: db.prepare<[number, string], FileRecord>(
      `SELECT ${RECORD_COLUMNS} FROM files WHERE size = ? AND signature = ?`,
    ),
    insert: db.prepare<{
      rootId: number;
      relPath: string;
      dir: string;
      name: string;
      ext: string;
      size: number;
      mtimeMs: number;
      fileId: string | null;
      signature: string | null;
      readError: string | null;
      now: number;
    }>(`
      INSERT INTO files
        (root_id, rel_path, dir, name, ext, size, mtime_ms, file_id, signature, read_error, added_at)
      VALUES
        (@rootId, @relPath, @dir, @name, @ext, @size, @mtimeMs, @fileId, @signature, @readError, @now)`),
    relocate: db.prepare<{
      id: number;
      rootId: number;
      relPath: string;
      dir: string;
      name: string;
      ext: string;
      mtimeMs: number;
      fileId: string | null;
    }>(`
      UPDATE files
      SET root_id = @rootId, rel_path = @relPath, dir = @dir, name = @name, ext = @ext,
          mtime_ms = @mtimeMs, file_id = @fileId, missing_since = NULL
      WHERE id = @id`),
    setContent: db.prepare<{
      id: number;
      size: number;
      mtimeMs: number;
      fileId: string | null;
      signature: string | null;
      readError: string | null;
    }>(`
      UPDATE files
      SET size = @size, mtime_ms = @mtimeMs, file_id = @fileId, signature = @signature,
          read_error = @readError, missing_since = NULL, probed_at = NULL
      WHERE id = @id`),
    setSeen: db.prepare<{ id: number; mtimeMs: number; fileId: string | null }>(`
      UPDATE files SET mtime_ms = @mtimeMs, file_id = @fileId, missing_since = NULL
      WHERE id = @id`),
    setMissing: db.prepare<[number, number]>(
      'UPDATE files SET missing_since = ? WHERE id = ? AND missing_since IS NULL',
    ),
    delete: db.prepare<[number]>('DELETE FROM files WHERE id = ?'),
    handOver: db.prepare<{ gone: number; kept: number }>(`
      INSERT OR IGNORE INTO title_files (title_id, file_id, extra, part, version)
      SELECT title_id, @kept, extra, part, version FROM title_files WHERE file_id = @gone`),
    unprobed: db.prepare<[number], FileRecord>(`
      SELECT ${RECORD_COLUMNS} FROM files
      WHERE root_id = ? AND probed_at IS NULL AND missing_since IS NULL AND signature IS NOT NULL
      ORDER BY rel_path`),
    setMedia: db.prepare<{
      id: number;
      durationMs: number | null;
      width: number | null;
      height: number | null;
      videoCodec: string | null;
      now: number;
    }>(`
      UPDATE files
      SET duration_ms = @durationMs, width = @width, height = @height,
          video_codec = @videoCodec, probed_at = @now
      WHERE id = @id`),
    summaries: db.prepare<[string], SummaryRow>(`
      SELECT
        f.id, f.root_id AS rootId, f.dir, f.name, f.ext, f.size, f.mtime_ms AS mtimeMs,
        f.missing_since IS NOT NULL AS missing,
        f.signature IS NULL AS unreadable, f.signature,
        f.duration_ms AS durationMs, f.width, f.height,
        l.title_id AS titleId, t.name AS titleName, t.kind AS titleKind,
        e.season, e.number, e.aired, s.id AS showId, s.name AS showName,
        f.missing_since IS NULL AND f.signature IS NOT NULL AND EXISTS (
          SELECT 1 FROM files d
          WHERE d.size = f.size AND d.signature = f.signature AND d.id <> f.id
            AND d.missing_since IS NULL
        ) AS duplicate
      FROM files f
      LEFT JOIN title_files l ON l.file_id = f.id AND l.title_id = (
        SELECT MIN(title_id) FROM title_files WHERE file_id = f.id)
      LEFT JOIN titles t ON t.id = l.title_id
      LEFT JOIN episodes e ON e.title_id = l.title_id
      LEFT JOIN titles s ON s.id = e.show_id
      WHERE f.id IN (SELECT value FROM json_each(?))`),
    counts: db.prepare<[], { fileCount: number; missingCount: number }>(`
      SELECT COUNT(*) AS fileCount, COUNT(missing_since) AS missingCount FROM files`),
    signatures: db
      .prepare<[], string>('SELECT DISTINCT signature FROM files WHERE signature IS NOT NULL')
      .pluck(),
  };
}

/** The files of the catalog. Every write is one statement: a scan stopped halfway leaves no file half written. */
export class FilesRepository {
  private readonly db: Db;
  private readonly statements: ReturnType<typeof prepareStatements>;
  /** The frame taken from a content (see `Frames`), once one was. */
  private readonly frameOf: (signature: string | null) => string | null;

  constructor(db: Db, frameOf: (signature: string | null) => string | null = () => null) {
    this.db = db;
    this.statements = prepareStatements(db);
    this.frameOf = frameOf;
  }

  /** Runs `work` inside one SQLite transaction so batched scan writes commit once. */
  transaction<T>(work: () => T): T {
    return this.db.transaction(work)();
  }

  get(id: number): FileRecord | undefined {
    return this.statements.get.get(id);
  }

  /** Every file known below a root, missing ones included. */
  byRoot(rootId: number): FileRecord[] {
    return this.statements.byRoot.all(rootId);
  }

  /** The missing files of the other roots: one of them may be what a scan finds at a new path. */
  missingElsewhere(rootId: number): FileRecord[] {
    return this.statements.missingElsewhere.all(rootId);
  }

  /** The files with that content, wherever they are, missing ones included. */
  bySignature(size: number, signature: string): FileRecord[] {
    return this.statements.bySignature.all(size, signature);
  }

  insert(rootId: number, file: FileOnDisk, content: Content, now: number): number {
    const result = this.statements.insert.run({
      rootId,
      ...file,
      ...splitRelative(file.relPath),
      ...content,
      now,
    });
    return Number(result.lastInsertRowid);
  }

  /**
   * The file `id` is now `file`, below `rootId`: it was renamed or moved, its content unchanged. It
   * keeps its id, and so all the catalog knows about it.
   */
  relocate(id: number, rootId: number, file: FileOnDisk): void {
    const { relPath, mtimeMs, fileId } = file;
    this.statements.relocate.run({
      id,
      rootId,
      relPath,
      mtimeMs,
      fileId,
      ...splitRelative(relPath),
    });
  }

  /** The file at the path of `id` has other content now, or could be read at last. */
  setContent(id: number, file: FileOnDisk, content: Content): void {
    const { size, mtimeMs, fileId } = file;
    this.statements.setContent.run({ id, size, mtimeMs, fileId, ...content });
  }

  /** The file `id` is where it was, its content unchanged: a missing one is back. */
  setSeen(id: number, file: FileOnDisk): void {
    this.statements.setSeen.run({ id, mtimeMs: file.mtimeMs, fileId: file.fileId });
  }

  /** The file stays in the catalog: it may come back, with its drive or from a backup. */
  setMissing(id: number, now: number): void {
    this.statements.setMissing.run(now, id);
  }

  delete(id: number): void {
    this.statements.delete.run(id);
  }

  /**
   * The file `gone` is no more and `kept`, which has the same content, carries on for it: `kept` is
   * now a file of the films `gone` was a file of.
   */
  handOver(gone: number, kept: number): void {
    this.db.transaction(() => {
      this.statements.handOver.run({ gone, kept });
      this.statements.delete.run(gone);
    })();
  }

  /** The files on disk below a root whose running time was not read yet, by path. */
  unprobed(rootId: number): FileRecord[] {
    return this.statements.unprobed.all(rootId);
  }

  /** What was read of the content of a file; all `null` when nothing could be. */
  setMedia(id: number, info: MediaInfo, now: number): void {
    this.statements.setMedia.run({ id, ...info, now });
  }

  summaries(ids: readonly number[]): FileSummary[] {
    return this.statements.summaries
      .all(jsonIds(ids))
      .map(
        ({
          missing,
          unreadable,
          duplicate,
          titleId,
          titleName,
          titleKind,
          season,
          number,
          aired,
          showId,
          showName,
          signature,
          ...row
        }): FileSummary => ({
          ...row,
          frame: this.frameOf(signature),
          state: stateOf(missing !== 0, unreadable !== 0),
          duplicate: duplicate !== 0,
          // The file of an episode is shown as a file of its show.
          ...(titleKind === 'episode'
            ? {
                titleKind: 'show',
                titleId: showId,
                titleName: [
                  showName ?? '',
                  episodeLabel({ season, number, aired, name: titleName ?? '' }),
                ]
                  .filter((part) => part !== '')
                  .join(' · '),
              }
            : {
                // An episode is given as its show, above.
                titleKind: titleKind === null || titleKind === 'film' ? titleKind : 'show',
                titleId,
                titleName,
              }),
        }),
      );
  }

  /** The contents of the files of the catalog, missing ones included. */
  signatures(): string[] {
    return this.statements.signatures.all();
  }

  counts(): { fileCount: number; missingCount: number } {
    return this.statements.counts.get() ?? { fileCount: 0, missingCount: 0 };
  }
}

function stateOf(missing: boolean, unreadable: boolean): FileState {
  if (missing) {
    return 'missing';
  }
  return unreadable ? 'unreadable' : 'present';
}
