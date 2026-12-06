import { mkdirSync, readdirSync, rmSync } from 'node:fs';
import path from 'node:path';
import type { Db } from './database';

/**
 * Copies of the catalogue, kept beside it: the catalogue is typed in by hand over years, and no
 * other copy of that work exists. One is made before a migration changes the schema, and one each
 * day the app is used. They are whole SQLite databases: restoring one is replacing the catalogue
 * file with it while the app is closed.
 */

/** Daily copies kept; older ones are deleted. Copies made before a migration are all kept. */
export const DAILY_BACKUPS_KEPT = 7;

const DAILY = /^catalogue-(\d{4}-\d{2}-\d{2})\.db$/;

/** `2026-11-29`, in local time: a day is the user's day. */
function dayOf(now: number): string {
  const date = new Date(now);
  const two = (value: number): string => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`;
}

/** Writes a consistent copy of `db` to `target`, which must not exist. */
function copyTo(db: Db, target: string): void {
  mkdirSync(path.dirname(target), { recursive: true });
  db.prepare('VACUUM INTO ?').run(target);
}

/**
 * Copies the catalogue as it is at schema `version`, before migrations change it. Returns the path
 * of the copy.
 */
export function backupBeforeMigration(db: Db, dir: string, version: number, now: number): string {
  const target = path.join(dir, `catalogue-before-migration-${version + 1}-${now}.db`);
  copyTo(db, target);
  return target;
}

/**
 * Makes today's copy of the catalogue unless there is one, and deletes the daily copies beyond the
 * `DAILY_BACKUPS_KEPT` latest. Returns the path of the copy made, or `null`.
 */
export function backupDaily(db: Db, dir: string, now: number): string | null {
  const today = `catalogue-${dayOf(now)}.db`;
  const dailies = listDailies(dir);
  if (dailies.includes(today)) {
    return null;
  }
  const target = path.join(dir, today);
  copyTo(db, target);
  for (const old of [...dailies, today].sort().slice(0, -DAILY_BACKUPS_KEPT)) {
    rmSync(path.join(dir, old), { force: true });
  }
  return target;
}

function listDailies(dir: string): string[] {
  try {
    return readdirSync(dir).filter((name) => DAILY.test(name));
  } catch {
    return [];
  }
}
