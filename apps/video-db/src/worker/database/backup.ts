import { mkdirSync, readdirSync, renameSync, rmSync } from 'node:fs';
import path from 'node:path';
import type { Db } from './database';

/**
 * Copies of a SQLite database, kept beside it: hand-entered work lives only in that file. One is
 * made before a migration changes the schema, and one each day the app is used. Each copy is a
 * whole SQLite database: restoring one is replacing the live database file with it while the app
 * is closed.
 */

/** Daily copies kept; older ones are deleted. Copies made before a migration are all kept. */
export const DAILY_BACKUPS_KEPT = 7;

let nextTempId = 0;

/** `2026-11-29`, in local time: a day is the user's day. */
function dayOf(now: number): string {
  const date = new Date(now);
  const two = (value: number): string => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`;
}

/**
 * Writes a consistent copy of `db` to `target` via a temporary `.part` file, then renames it into
 * place so an interrupted copy never leaves a truncated file at `target`.
 */
function copyTo(db: Db, target: string): void {
  mkdirSync(path.dirname(target), { recursive: true });
  nextTempId += 1;
  const temp = `${target}.${process.pid}.${nextTempId}.part`;
  rmSync(temp, { force: true, maxRetries: 5 });
  try {
    db.prepare('VACUUM INTO ?').run(temp);
    renameSync(temp, target);
  } catch (error) {
    rmSync(temp, { force: true, maxRetries: 5 });
    throw error;
  }
}

/**
 * Copies the database as it is at schema `version`, before migrations change it. Returns the path
 * of the copy.
 */
export function backupBeforeMigration(
  db: Db,
  dir: string,
  prefix: string,
  version: number,
  now: number,
): string {
  const target = path.join(dir, `${prefix}-before-migration-${version + 1}-${now}.db`);
  copyTo(db, target);
  return target;
}

/**
 * Makes today's copy of the database unless there is one, removes stale `.part` files left by an
 * interrupted backup, and deletes the daily copies beyond the `DAILY_BACKUPS_KEPT` latest. Returns
 * the path of the copy made, or `null`.
 */
export function backupDaily(db: Db, dir: string, prefix: string, now: number): string | null {
  cleanStaleParts(dir, prefix);
  const today = `${prefix}-${dayOf(now)}.db`;
  const dailies = listDailies(dir, prefix);
  if (dailies.includes(today)) {
    return null;
  }
  const target = path.join(dir, today);
  copyTo(db, target);
  for (const old of [...dailies, today].sort().slice(0, -DAILY_BACKUPS_KEPT)) {
    rmSync(path.join(dir, old), { force: true, maxRetries: 5 });
  }
  return target;
}

function listDailies(dir: string, prefix: string): string[] {
  const pattern = new RegExp(`^${escapeRegExp(prefix)}-(\\d{4}-\\d{2}-\\d{2})\\.db$`);
  try {
    return readdirSync(dir).filter((name) => pattern.test(name));
  } catch {
    return [];
  }
}

function cleanStaleParts(dir: string, prefix: string): void {
  const start = `${prefix}-`;
  let entries: string[];
  try {
    entries = readdirSync(dir);
  } catch {
    // Directory does not exist yet or cannot be read.
    return;
  }
  for (const name of entries) {
    if (name.startsWith(start) && name.endsWith('.part')) {
      try {
        rmSync(path.join(dir, name), { force: true, maxRetries: 5 });
      } catch {
        // Ignore a transient lock; the next run removes it.
      }
    }
  }
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
