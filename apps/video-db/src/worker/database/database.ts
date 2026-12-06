import { NEWER_CATALOGUE_MESSAGE } from '@shared/worker-api';
import Database from 'better-sqlite3';
import { existsSync } from 'node:fs';
import { backupBeforeMigration } from './backup';
import { MIGRATIONS } from './migrations';

export type Db = Database.Database;

export interface OpenOptions {
  /** Where a copy of the catalogue goes before a migration changes it; none is made without it. */
  readonly backupDir?: string;
  readonly now?: () => number;
}

/**
 * Opens (or creates) the catalogue database and brings its schema up to date, after copying it to
 * `backupDir` when it has migrations to run. Throws `NewerCatalogueError` for a catalogue this
 * build cannot read.
 */
export function openDatabase(file: string, options: OpenOptions = {}): Db {
  const existed = file !== ':memory:' && existsSync(file);
  const db = new Database(file);
  db.pragma('journal_mode = WAL');
  db.pragma('synchronous = NORMAL');
  db.pragma('foreign_keys = ON');
  db.pragma('temp_store = MEMORY');
  db.pragma('cache_size = -65536'); // 64 MiB
  db.pragma('mmap_size = 268435456'); // 256 MiB
  try {
    const current = schemaVersion(db);
    if (current > MIGRATIONS.length) {
      throw new NewerCatalogueError();
    }
    if (existed && current < MIGRATIONS.length && options.backupDir !== undefined) {
      backupBeforeMigration(db, options.backupDir, current, (options.now ?? Date.now)());
    }
    migrate(db);
  } catch (error) {
    // Nobody else can close it: the caller never gets the database it could not open.
    db.close();
    throw error;
  }
  return db;
}

/**
 * The catalogue was last opened by a build that knows more migrations than this one: its schema
 * cannot be read here. Its message is the sentence the main process shows the user.
 */
export class NewerCatalogueError extends Error {
  override readonly name = 'NewerCatalogueError';

  constructor() {
    super(NEWER_CATALOGUE_MESSAGE);
  }
}

export function schemaVersion(db: Db): number {
  return db.pragma('user_version', { simple: true }) as number;
}

/**
 * Applies the migrations the database has not had yet, each in its own transaction. Throws
 * `NewerCatalogueError`, changing nothing, when it has had more than this build knows.
 */
export function migrate(db: Db): void {
  const current = schemaVersion(db);
  if (current > MIGRATIONS.length) {
    throw new NewerCatalogueError();
  }
  MIGRATIONS.slice(current).forEach((sql, offset) => {
    db.transaction(() => {
      db.exec(sql);
      db.pragma(`user_version = ${current + offset + 1}`);
    })();
  });
}

/** Binds a list of integers as one JSON parameter, for `IN (SELECT value FROM json_each(?))`. */
export function jsonIds(ids: Iterable<number>): string {
  return JSON.stringify(Array.from(ids));
}
