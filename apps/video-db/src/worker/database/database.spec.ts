import Database from 'better-sqlite3';
import { existsSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { makeTempDir, removeTempDir } from '../testing/temp-dir';
import { backupDaily, DAILY_BACKUPS_KEPT } from './backup';
import { migrate, NewerCatalogError, openDatabase, schemaVersion } from './database';
import { MIGRATIONS } from './migrations';

describe('the catalog database', () => {
  let dir: string;
  let file: string;
  let backupDir: string;

  beforeEach(() => {
    dir = makeTempDir('database');
    file = path.join(dir, 'catalog.db');
    backupDir = path.join(dir, 'backups');
  });

  afterEach(() => {
    removeTempDir(dir);
  });

  /** A catalog file as it is before any migration: the oldest a build can meet. */
  const olderCatalog = (): void => {
    new Database(file).close();
  };

  it('creates the catalog at the latest schema, without a copy', () => {
    const db = openDatabase(file, { backupDir });

    expect(schemaVersion(db)).toBe(MIGRATIONS.length);
    expect(existsSync(backupDir)).toBe(false);
    db.close();
  });

  it('opens a catalog that is up to date without copying it', () => {
    openDatabase(file, { backupDir }).close();

    openDatabase(file, { backupDir }).close();

    expect(existsSync(backupDir)).toBe(false);
  });

  it('copies a catalog before a migration changes it', () => {
    olderCatalog();

    const db = openDatabase(file, { backupDir, now: () => 1234 });

    expect(schemaVersion(db)).toBe(MIGRATIONS.length);
    expect(readdirSync(backupDir)).toEqual(['catalog-before-migration-1-1234.db']);
    const copy = new Database(path.join(backupDir, 'catalog-before-migration-1-1234.db'));
    expect(copy.pragma('user_version', { simple: true })).toBe(0);
    copy.close();
    db.close();
  });

  it('makes the folders listed before series came folders of films', () => {
    const older = new Database(file);
    // In one transaction: a commit for each statement makes the disk sync hundreds of times.
    older.transaction(() => {
      for (const migration of MIGRATIONS.slice(0, 3)) {
        older.exec(migration);
      }
      older.pragma('user_version = 3');
      older.prepare('INSERT INTO roots (path, created_at) VALUES (?, ?)').run('D:\\Media', 1);
    })();
    older.close();

    const db = openDatabase(file, { backupDir });

    expect(db.prepare('SELECT path, kind FROM roots').all()).toEqual([
      { path: 'D:\\Media', kind: 'films' },
    ]);
    expect(() =>
      db
        .prepare(`INSERT INTO roots (path, kind, created_at) VALUES ('D:\\Music', 'music', 1)`)
        .run(),
    ).toThrow();
    db.close();
  });

  it('rewrites stored cancelled scan outcomes to canceled while leaving other fields alone', () => {
    const older = new Database(file);
    older.transaction(() => {
      for (const migration of MIGRATIONS.slice(0, 7)) {
        older.exec(migration);
      }
      older.pragma('user_version = 7');
      older.prepare('INSERT INTO roots (id, path, created_at) VALUES (1, ?, 1)').run('/films');
      const insertScan = older.prepare(
        'INSERT INTO scans (root_id, finished_at, report) VALUES (1, ?, ?)',
      );
      insertScan.run(
        2,
        JSON.stringify({
          rootId: 1,
          startedAt: 1,
          finishedAt: 2,
          outcome: 'cancelled',
          hold: null,
          counts: {
            found: 1,
            added: 1,
            changed: 0,
            moved: 0,
            returned: 0,
            missing: 0,
            unchanged: 0,
            duplicates: 0,
            unreadable: 1,
          },
          problems: [{ path: 'cancelled.mkv', message: 'cannot read' }],
        }),
      );
      insertScan.run(
        4,
        JSON.stringify({
          rootId: 1,
          startedAt: 3,
          finishedAt: 4,
          outcome: 'done',
          hold: null,
          counts: {
            found: 1,
            added: 0,
            changed: 0,
            moved: 0,
            returned: 0,
            missing: 0,
            unchanged: 1,
            duplicates: 0,
            unreadable: 0,
          },
          problems: [],
        }),
      );
    })();
    older.close();

    const db = openDatabase(file, { backupDir, now: () => 5678 });

    expect(schemaVersion(db)).toBe(MIGRATIONS.length);
    expect(readdirSync(backupDir)).toEqual(['catalog-before-migration-8-5678.db']);
    const reports = (
      db.prepare('SELECT report FROM scans ORDER BY id').pluck().all() as string[]
    ).map((raw) => JSON.parse(raw) as { outcome: string; problems: { path: string }[] });
    expect(reports[0]).toMatchObject({
      outcome: 'canceled',
      problems: [{ path: 'cancelled.mkv' }],
    });
    expect(reports[1]).toMatchObject({ outcome: 'done' });
    db.close();
  });

  it('upgrades a v8 catalog to aligned indexes and a trigram people index', () => {
    const older = new Database(file);
    older.transaction(() => {
      for (const migration of MIGRATIONS.slice(0, 8)) {
        older.exec(migration);
      }
      older.pragma('user_version = 8');
      older
        .prepare('INSERT INTO people (id, name, name_key) VALUES (1, ?, ?)')
        .run('Martin Vance', 'martin vance');
      older
        .prepare('INSERT INTO person_names (person_id, name, name_key) VALUES (1, ?, ?)')
        .run('M. Vance', 'm vance');
    })();
    older.close();

    const db = openDatabase(file, { backupDir, now: () => 9012 });

    expect(schemaVersion(db)).toBe(MIGRATIONS.length);
    expect(readdirSync(backupDir)).toEqual(['catalog-before-migration-9-9012.db']);
    const indexNames = db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'index' ORDER BY name")
      .pluck()
      .all() as string[];
    expect(indexNames).toEqual(
      expect.arrayContaining([
        'files_added',
        'files_unproposed',
        'titles_added',
        'titles_kind',
        'titles_year',
      ]),
    );
    const searchPeople = (term: string): number[] =>
      db
        .prepare<[string], number>(
          'SELECT rowid FROM people_fts WHERE people_fts MATCH ? ORDER BY rowid',
        )
        .pluck()
        .all(`"${term}"`);
    expect(searchPeople('van')).toEqual([1]);
    expect(searchPeople('m vance')).toEqual([1]);

    db.prepare('INSERT INTO people (id, name, name_key) VALUES (2, ?, ?)').run(
      'Claire Bennett',
      'claire bennett',
    );
    db.prepare('INSERT INTO person_names (person_id, name, name_key) VALUES (2, ?, ?)').run(
      'C. Bennett',
      'c bennett',
    );
    expect(searchPeople('ben')).toEqual([2]);

    db.prepare('UPDATE people SET name = ?, name_key = ? WHERE id = 2').run(
      'Claire Halvorsen',
      'claire halvorsen',
    );
    expect(searchPeople('halv')).toEqual([2]);
    expect(searchPeople('c ben')).toEqual([2]);

    db.prepare('DELETE FROM person_names WHERE person_id = 2').run();
    expect(searchPeople('ben')).toEqual([]);

    db.prepare('DELETE FROM people WHERE id = 1').run();
    expect(searchPeople('van')).toEqual([]);

    expect(() =>
      db.exec("INSERT INTO people_fts(people_fts) VALUES ('integrity-check')"),
    ).not.toThrow();
    db.close();
  });

  it('upgrades cleanly from every prior schema version', () => {
    for (let version = 1; version < MIGRATIONS.length; version++) {
      const candidate = path.join(dir, `from-v${version}.db`);
      const older = new Database(candidate);
      older.transaction(() => {
        for (const migration of MIGRATIONS.slice(0, version)) {
          older.exec(migration);
        }
        older.pragma(`user_version = ${version}`);
      })();
      older.close();

      const upgraded = openDatabase(candidate);
      expect(schemaVersion(upgraded)).toBe(MIGRATIONS.length);
      upgraded.close();
    }
  });

  it('refuses a catalog made by a newer build, and leaves it as it is', () => {
    const db = new Database(file);
    db.pragma(`user_version = ${MIGRATIONS.length + 1}`);
    db.close();

    expect(() => openDatabase(file, { backupDir })).toThrow(NewerCatalogError);

    const after = new Database(file);
    expect(after.pragma('user_version', { simple: true })).toBe(MIGRATIONS.length + 1);
    expect(() => {
      migrate(after);
    }).toThrow(NewerCatalogError);
    after.close();
    expect(existsSync(backupDir)).toBe(false);
  });

  it('finds text in names and folders whatever its case and accents', () => {
    const db = openDatabase(':memory:');
    db.prepare('INSERT INTO roots (id, path, created_at) VALUES (1, ?, 0)').run('/films');
    db.prepare(
      `INSERT INTO files (root_id, rel_path, dir, name, ext, size, mtime_ms, added_at)
       VALUES (1, ?, ?, ?, 'avi', 1, 0, 0)`,
    ).run('Lefèvre/Le Café Noël.avi', 'Lefèvre', 'Le Café Noël.avi');
    const match = db.prepare<[string], { name: string }>(
      'SELECT name FROM files WHERE id IN (SELECT rowid FROM files_fts WHERE files_fts MATCH ?)',
    );

    expect(match.all('"cafe noel"')).toHaveLength(1);
    expect(match.all('"LEFEVRE"')).toHaveLength(1);
    expect(match.all('"mère"')).toHaveLength(0);
    db.close();
  });

  describe('daily copies', () => {
    const DAY = 24 * 60 * 60 * 1000;
    const NOON = new Date(2026, 10, 29, 12).getTime();

    it('makes one copy a day', () => {
      const db = openDatabase(file);

      const first = backupDaily(db, backupDir, 'catalog', NOON);
      const again = backupDaily(db, backupDir, 'catalog', NOON + 60_000);

      expect(first).toBe(path.join(backupDir, 'catalog-2026-11-29.db'));
      expect(again).toBeNull();
      expect(readdirSync(backupDir)).toEqual(['catalog-2026-11-29.db']);
      db.close();
    });

    it('copies what the catalog holds', () => {
      const db = openDatabase(file);
      db.prepare('INSERT INTO roots (path, created_at) VALUES (?, ?)').run('/films', 1);

      const copy = backupDaily(db, backupDir, 'catalog', NOON);

      const copied = new Database(copy ?? '');
      expect(copied.prepare('SELECT path FROM roots').pluck().all()).toEqual(['/films']);
      copied.close();
      db.close();
    });

    it('keeps the latest daily copies, and every copy made before a migration', () => {
      const db = openDatabase(file);
      for (let day = 0; day < DAILY_BACKUPS_KEPT + 3; day++) {
        backupDaily(db, backupDir, 'catalog', NOON + day * DAY);
      }
      writeFileSync(path.join(backupDir, 'catalog-before-migration-2-1.db'), '');

      backupDaily(db, backupDir, 'catalog', NOON + (DAILY_BACKUPS_KEPT + 3) * DAY);

      const kept = readdirSync(backupDir).sort();
      expect(kept).toHaveLength(DAILY_BACKUPS_KEPT + 1);
      expect(kept).toContain('catalog-before-migration-2-1.db');
      expect(kept).toContain('catalog-2026-12-09.db');
      expect(kept).not.toContain('catalog-2026-11-29.db');
      db.close();
    });
  });
});
