import type { FolderKind, ScanReport } from '@shared/model';
import type { Db } from '../database/database';

export interface RootRecord {
  readonly id: number;
  readonly path: string;
  readonly kind: FolderKind;
  /** Device number of the folder at its last scan; `null` before the first one. */
  readonly volume: string | null;
}

export interface RootStats {
  readonly fileCount: number;
  readonly missingCount: number;
}

function prepareStatements(db: Db) {
  return {
    list: db.prepare<[], RootRecord>('SELECT id, path, kind, volume FROM roots ORDER BY path'),
    get: db.prepare<[number], RootRecord>('SELECT id, path, kind, volume FROM roots WHERE id = ?'),
    insert: db.prepare<[string, FolderKind, number]>(
      'INSERT INTO roots (path, kind, created_at) VALUES (?, ?, ?)',
    ),
    delete: db.prepare<[number]>('DELETE FROM roots WHERE id = ?'),
    setVolume: db.prepare<[string | null, number]>('UPDATE roots SET volume = ? WHERE id = ?'),
    stats: db.prepare<[{ id: number }], RootStats>(`
      SELECT
        (SELECT COUNT(*) FROM files WHERE root_id = @id) AS fileCount,
        (SELECT COUNT(*) FROM files WHERE root_id = @id AND missing_since IS NOT NULL)
          AS missingCount`),
    addScan: db.prepare<[number, number, string]>(
      'INSERT INTO scans (root_id, finished_at, report) VALUES (?, ?, ?)',
    ),
    lastScan: db.prepare<[number], { report: string }>(
      'SELECT report FROM scans WHERE root_id = ? ORDER BY id DESC LIMIT 1',
    ),
  };
}

export class RootsRepository {
  private readonly statements: ReturnType<typeof prepareStatements>;

  constructor(db: Db) {
    this.statements = prepareStatements(db);
  }

  list(): RootRecord[] {
    return this.statements.list.all();
  }

  /** The folders of `kind`, in the order of their paths. */
  ofKind(kind: FolderKind): RootRecord[] {
    return this.list().filter((root) => root.kind === kind);
  }

  get(id: number): RootRecord | undefined {
    return this.statements.get.get(id);
  }

  insert(path: string, kind: FolderKind, now: number): RootRecord {
    const id = Number(this.statements.insert.run(path, kind, now).lastInsertRowid);
    return { id, path, kind, volume: null };
  }

  /** Deleting a root takes its files out of the catalogue, and its scans. */
  delete(id: number): void {
    this.statements.delete.run(id);
  }

  setVolume(id: number, volume: string | null): void {
    this.statements.setVolume.run(volume, id);
  }

  stats(id: number): RootStats {
    return this.statements.stats.get({ id }) ?? { fileCount: 0, missingCount: 0 };
  }

  addScan(report: ScanReport): void {
    this.statements.addScan.run(report.rootId, report.finishedAt, JSON.stringify(report));
  }

  lastScan(id: number): ScanReport | null {
    const row = this.statements.lastScan.get(id);
    return row === undefined ? null : (JSON.parse(row.report) as ScanReport);
  }
}
