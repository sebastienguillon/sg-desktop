import { NEWER_LIBRARY_MESSAGE } from '@shared/worker-api';
import Database from 'better-sqlite3';
import { existsSync } from 'node:fs';
import { backupBeforeMigration } from './backup';
import { MIGRATIONS } from './migrations';

export type Db = Database.Database;

export interface OpenOptions {
  /** Where a copy of the library goes before a migration changes it; none is made without it. */
  readonly backupDir?: string;
  readonly now?: () => number;
}

/**
 * Opens (or creates) the library database and brings its schema up to date, after copying it to
 * `backupDir` when it has migrations to run. Throws `NewerLibraryError` for a library this build
 * cannot read.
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
      throw new NewerLibraryError();
    }
    if (existed && current < MIGRATIONS.length && options.backupDir !== undefined) {
      backupBeforeMigration(db, options.backupDir, 'library', current, (options.now ?? Date.now)());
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
 * The library was last opened by a build that knows more migrations than this one: its schema
 * cannot be read here. Its message is the sentence the main process shows the user.
 */
export class NewerLibraryError extends Error {
  override readonly name = 'NewerLibraryError';

  constructor() {
    super(NEWER_LIBRARY_MESSAGE);
  }
}

export function schemaVersion(db: Db): number {
  return db.pragma('user_version', { simple: true }) as number;
}

/**
 * Applies the migrations the database has not had yet, each in its own transaction. Throws
 * `NewerLibraryError`, changing nothing, when it has had more than this build knows.
 */
export function migrate(db: Db): void {
  const current = schemaVersion(db);
  if (current > MIGRATIONS.length) {
    throw new NewerLibraryError();
  }
  MIGRATIONS.slice(current).forEach((sql, offset) => {
    db.transaction(() => {
      db.exec(sql);
      db.pragma(`user_version = ${current + offset + 1}`);
    })();
  });
}

/** Refreshes SQLite's query planner statistics where table sizes changed meaningfully. */
export function optimizeDatabase(db: Db): void {
  db.pragma('optimize');
}

/** Binds a list of integers as one JSON parameter, for `IN (SELECT value FROM json_each(?))`. */
export function jsonIds(ids: Iterable<number>): string {
  return JSON.stringify(Array.from(ids));
}
