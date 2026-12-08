import Database from 'better-sqlite3';
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { backupBeforeMigration, backupDaily, DAILY_BACKUPS_KEPT } from './backup';

describe('database backups', () => {
  const DAY = 24 * 60 * 60 * 1000;
  const NOON = new Date(2026, 10, 29, 12).getTime();

  let dir: string;
  let file: string;
  let backupDir: string;

  beforeEach(() => {
    dir = mkdtempSync(path.join(os.tmpdir(), 'sg-db-backup-'));
    file = path.join(dir, 'data.db');
    backupDir = path.join(dir, 'backups');
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true, maxRetries: 10 });
  });

  function openSample(): Database.Database {
    const db = new Database(file);
    db.pragma('journal_mode = WAL');
    db.exec('CREATE TABLE IF NOT EXISTS items (name TEXT NOT NULL)');
    return db;
  }

  it('makes one daily copy per day without leaving temporary files behind', () => {
    const db = openSample();
    try {
      const first = backupDaily(db, backupDir, 'library', NOON);
      const again = backupDaily(db, backupDir, 'library', NOON + 60_000);

      expect(first).toBe(path.join(backupDir, 'library-2026-11-29.db'));
      expect(again).toBeNull();
      expect(readdirSync(backupDir)).toEqual(['library-2026-11-29.db']);
    } finally {
      db.close();
    }
  });

  it('copies live WAL data into a standalone SQLite database', () => {
    const db = openSample();
    try {
      db.prepare('INSERT INTO items (name) VALUES (?)').run('kept');

      const copyPath = backupDaily(db, backupDir, 'library', NOON);

      const copy = new Database(copyPath ?? '');
      try {
        expect(copy.prepare('SELECT name FROM items').pluck().all()).toEqual(['kept']);
      } finally {
        copy.close();
      }
    } finally {
      db.close();
    }
  });

  it('keeps the latest daily copies and every pre-migration copy', () => {
    const db = openSample();
    try {
      for (let day = 0; day < DAILY_BACKUPS_KEPT + 3; day++) {
        backupDaily(db, backupDir, 'library', NOON + day * DAY);
      }
      backupBeforeMigration(db, backupDir, 'library', 2, 1234);

      backupDaily(db, backupDir, 'library', NOON + (DAILY_BACKUPS_KEPT + 3) * DAY);

      const kept = readdirSync(backupDir).sort();
      expect(kept).toHaveLength(DAILY_BACKUPS_KEPT + 1);
      expect(kept).toContain('library-before-migration-3-1234.db');
      expect(kept).toContain('library-2026-12-09.db');
      expect(kept).not.toContain('library-2026-11-29.db');
    } finally {
      db.close();
    }
  });

  it("removes stale .part files and still writes today's backup", async () => {
    const db = openSample();
    try {
      mkdirSync(backupDir, { recursive: true });
      writeFileSync(path.join(backupDir, 'library-2026-11-29.db.999.1.part'), 'partial');

      const copy = backupDaily(db, backupDir, 'library', NOON);

      expect(copy).toBe(path.join(backupDir, 'library-2026-11-29.db'));
      await vi.waitFor(() => {
        expect(readdirSync(backupDir)).toEqual(['library-2026-11-29.db']);
      });
    } finally {
      db.close();
    }
  });

  it('leaves no partial or target file when VACUUM INTO fails', () => {
    const db = openSample();
    db.close();

    expect(() => backupDaily(db, backupDir, 'library', NOON)).toThrow();
    expect(readdirSync(backupDir)).toEqual([]);
  });
});
