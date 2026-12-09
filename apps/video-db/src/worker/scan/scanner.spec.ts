import type { ScanCounts } from '@shared/model';
import { NO_COUNTS } from '@shared/model';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TestCatalog } from '../testing/test-catalog';
import { createTestCatalog } from '../testing/test-catalog';
import { DISK, RootUnreachableError } from './scanner';

describe('scan', () => {
  let catalog: TestCatalog;

  const counts = (changes: Partial<ScanCounts>): ScanCounts => ({ ...NO_COUNTS, ...changes });
  /** Has the scans read files as on a volume without file ids (FAT, exFAT, some shares). */
  const withoutFileIds = (): void => {
    catalog.disk.listVideoFiles = async (root, signal) =>
      (await DISK.listVideoFiles(root, signal)).map((file) => ({ ...file, fileId: null }));
  };
  /** Watches which files the scans open. */
  const watchReads = (): ReturnType<typeof vi.fn<typeof DISK.signatureOf>> => {
    const read = vi.fn(DISK.signatureOf);
    catalog.disk.signatureOf = read;
    return read;
  };

  beforeEach(() => {
    catalog = createTestCatalog();
  });

  afterEach(() => {
    catalog.dispose();
  });

  describe('listing', () => {
    it('lists the video files below the folder, at any depth', async () => {
      catalog.write('Cold Harbor (1996).mkv');
      catalog.write('Vance, Martin/[Vance, Martin - 1988] Morning Fog.mkv');
      catalog.write('Vance, Martin/notes.txt');
      catalog.write('Vance, Martin/poster.jpg');

      const report = await catalog.scan();

      expect(report.outcome).toBe('done');
      expect(report.counts).toEqual(counts({ found: 2, added: 2 }));
      expect(catalog.records().map((file) => file.relPath)).toEqual([
        'Cold Harbor (1996).mkv',
        'Vance, Martin/[Vance, Martin - 1988] Morning Fog.mkv',
      ]);
      expect(
        catalog.summaries().map(({ dir, name, ext, state }) => [dir, name, ext, state]),
      ).toEqual([
        ['Vance, Martin', '[Vance, Martin - 1988] Morning Fog.mkv', 'mkv', 'present'],
        ['', 'Cold Harbor (1996).mkv', 'mkv', 'present'],
      ]);
    });

    it('does not enter tool folders or hidden folders, and passes over empty files', async () => {
      catalog.write('film.mkv');
      catalog.write('node_modules/pkg/clip.mp4');
      catalog.write('.cache/other.mkv');
      catalog.write('$RECYCLE.BIN/gone.avi');
      writeFileSync(path.join(catalog.root.path, 'empty.mkv'), '');

      const report = await catalog.scan();

      expect(report.counts.found).toBe(1);
      expect(catalog.records().map((file) => file.relPath)).toEqual(['film.mkv']);
    });

    it('lists a .ts file only when it is a transport stream, not TypeScript source', async () => {
      catalog.write('src/app.component.ts', 'export class AppComponent {}');
      const stream = Buffer.alloc(188 * 4);
      for (let packet = 0; packet < 4; packet++) {
        stream[packet * 188] = 0x47;
      }
      mkdirSync(path.join(catalog.root.path, 'tv'));
      writeFileSync(path.join(catalog.root.path, 'tv', 'recording.ts'), stream);

      await catalog.scan();

      expect(catalog.records().map((file) => file.relPath)).toEqual(['tv/recording.ts']);
    });

    it('refuses to scan a folder that is not there, changing nothing', async () => {
      catalog.write('film.mkv');
      await catalog.scan();
      catalog.disk.isDirectory = () => Promise.resolve(false);

      await expect(catalog.scan()).rejects.toBeInstanceOf(RootUnreachableError);

      expect(catalog.record('film.mkv')?.missingSince).toBeNull();
    });
  });

  describe('a second scan', () => {
    it('does not open a file that is where it was, with the size and date it had', async () => {
      catalog.write('a.mkv');
      catalog.write('b.mkv');
      await catalog.scan();
      const read = watchReads();

      const report = await catalog.scan();

      expect(report.counts).toEqual(counts({ found: 2, unchanged: 2 }));
      expect(read).not.toHaveBeenCalled();
    });

    it('adds the files that are new, and says which are copies', async () => {
      catalog.write('a.mkv', 'same content');
      await catalog.scan();
      catalog.write('copy of a.mkv', 'same content');
      catalog.write('b.mkv');

      const report = await catalog.scan();

      expect(report.counts).toEqual(counts({ found: 3, unchanged: 1, added: 2, duplicates: 1 }));
      expect(catalog.summaries().map(({ name, duplicate }) => [name, duplicate])).toEqual([
        ['a.mkv', true],
        ['b.mkv', false],
        ['copy of a.mkv', true],
      ]);
    });

    it('keeps the entry of a file whose content changed at the same path', async () => {
      catalog.write('film.mkv', 'the old rip');
      await catalog.scan();
      const before = catalog.record('film.mkv');
      catalog.write('film.mkv', 'a better rip');
      catalog.touch('film.mkv', 1_900_000_000);

      const report = await catalog.scan();

      const after = catalog.record('film.mkv');
      expect(report.counts).toEqual(counts({ found: 1, changed: 1 }));
      expect(after?.id).toBe(before?.id);
      expect(after?.signature).not.toBe(before?.signature);
    });

    it('reads a file whose date changed, and finds it unchanged', async () => {
      catalog.write('film.mkv');
      await catalog.scan();
      const before = catalog.record('film.mkv');
      catalog.touch('film.mkv', 1_900_000_000);
      const read = watchReads();

      const report = await catalog.scan();

      expect(report.counts).toEqual(counts({ found: 1, unchanged: 1 }));
      expect(read).toHaveBeenCalledTimes(1);
      expect(catalog.record('film.mkv')).toEqual({ ...before, mtimeMs: 1_900_000_000_000 });
    });
  });

  describe('a renamed or moved file', () => {
    it('keeps its entry, without being opened, on a volume with file ids', async () => {
      catalog.write('Glass.City.1986.Final.Cut.mkv');
      await catalog.scan();
      const before = catalog.record('Glass.City.1986.Final.Cut.mkv');
      // Volumes without file ids take the other way, tested below.
      if ((before?.fileId ?? null) === null) {
        return;
      }
      catalog.move('Glass.City.1986.Final.Cut.mkv', 'Halvorsen, Nora/Glass City (1986).mkv');
      const read = watchReads();

      const report = await catalog.scan();

      expect(report.counts).toEqual(counts({ found: 1, moved: 1 }));
      expect(read).not.toHaveBeenCalled();
      expect(catalog.records()).toEqual([
        { ...before, relPath: 'Halvorsen, Nora/Glass City (1986).mkv' },
      ]);
      expect(catalog.summaries()[0]).toMatchObject({
        dir: 'Halvorsen, Nora',
        name: 'Glass City (1986).mkv',
      });
    });

    it('keeps its entry by its signature where there are no file ids', async () => {
      withoutFileIds();
      catalog.write('a.mkv');
      catalog.write('b.mkv');
      await catalog.scan();
      const before = catalog.record('a.mkv');
      catalog.move('a.mkv', 'elsewhere/renamed.mkv');

      const report = await catalog.scan();

      expect(report.counts).toEqual(counts({ found: 2, unchanged: 1, moved: 1 }));
      expect(catalog.record('elsewhere/renamed.mkv')?.id).toBe(before?.id);
      expect(catalog.records()).toHaveLength(2);
    });

    it('keeps its entry when its date changed on the way', async () => {
      catalog.write('a.mkv');
      await catalog.scan();
      const before = catalog.record('a.mkv');
      catalog.move('a.mkv', 'b.mkv');
      catalog.touch('b.mkv', 1_900_000_000);

      const report = await catalog.scan();

      expect(report.counts).toEqual(counts({ found: 1, moved: 1 }));
      expect(catalog.record('b.mkv')?.id).toBe(before?.id);
    });

    it('gives each of two identical files that moved the entry whose path ends like its own', async () => {
      withoutFileIds();
      catalog.write('one/intro.mkv', 'same');
      catalog.write('two/intro.mkv', 'same');
      await catalog.scan();
      const one = catalog.record('one/intro.mkv');
      const two = catalog.record('two/intro.mkv');
      catalog.move('one/intro.mkv', 'archive/one/intro.mkv');
      catalog.move('two/intro.mkv', 'archive/two/intro.mkv');

      const report = await catalog.scan();

      expect(report.counts.moved).toBe(2);
      expect(catalog.record('archive/one/intro.mkv')?.id).toBe(one?.id);
      expect(catalog.record('archive/two/intro.mkv')?.id).toBe(two?.id);
    });

    it('keeps its entry when it moved to another listed folder that is scanned first', async () => {
      const series = catalog.addRoot('series');
      catalog.write('special.mkv');
      await catalog.scan();
      const before = catalog.record('special.mkv');
      catalog.move('special.mkv', 'Show/special.mkv', { to: series });

      const there = await catalog.scan({ root: series });
      const here = await catalog.scan();

      expect(there.counts).toEqual(counts({ found: 1, moved: 1 }));
      expect(here.counts).toEqual(counts({ found: 0 }));
      expect(catalog.records()).toEqual([]);
      expect(catalog.record('Show/special.mkv', series)?.id).toBe(before?.id);
    });

    it('keeps its entry when it moved to another listed folder that is scanned last', async () => {
      const series = catalog.addRoot('series');
      catalog.write('special.mkv');
      await catalog.scan();
      const before = catalog.record('special.mkv');
      catalog.move('special.mkv', 'Show/special.mkv', { to: series });

      const here = await catalog.scan();
      const there = await catalog.scan({ root: series });

      expect(here.counts).toEqual(counts({ found: 0, missing: 1 }));
      expect(there.counts).toEqual(counts({ found: 1, moved: 1 }));
      expect(catalog.records()).toEqual([]);
      expect(catalog.record('Show/special.mkv', series)).toMatchObject({
        id: before?.id,
        missingSince: null,
      });
    });

    it('is one entry again once the folder it left, unplugged at first, is scanned', async () => {
      const series = catalog.addRoot('series');
      catalog.write('special.mkv');
      await catalog.scan();
      catalog.move('special.mkv', 'special.mkv', { to: series });
      // The folder it left cannot be reached: nothing says whether the file is still there.
      const reachable = catalog.disk.isDirectory;
      catalog.disk.isDirectory = (dir) =>
        dir === catalog.root.path ? Promise.resolve(false) : reachable(dir);

      const there = await catalog.scan({ root: series });

      expect(there.counts).toEqual(counts({ found: 1, added: 1, duplicates: 1 }));
      expect(catalog.records()).toHaveLength(1);

      catalog.disk.isDirectory = reachable;
      const here = await catalog.scan();

      expect(here.counts).toEqual(counts({ found: 0, moved: 1 }));
      expect(catalog.records()).toEqual([]);
      expect(catalog.records(series)).toHaveLength(1);
    });
  });

  describe('a file that is no longer found', () => {
    it('stays in the catalog, marked missing', async () => {
      catalog.write('a.mkv');
      catalog.write('b.mkv');
      await catalog.scan();
      catalog.remove('a.mkv');

      const report = await catalog.scan();

      expect(report.counts).toEqual(counts({ found: 1, unchanged: 1, missing: 1 }));
      expect(catalog.record('a.mkv')?.missingSince).toEqual(expect.any(Number));
      expect(catalog.summaries().map(({ name, state }) => [name, state])).toEqual([
        ['a.mkv', 'missing'],
        ['b.mkv', 'present'],
      ]);
    });

    it('is not counted again by the scans that follow', async () => {
      catalog.write('a.mkv');
      await catalog.scan();
      catalog.remove('a.mkv');
      await catalog.scan();

      const report = await catalog.scan();

      expect(report.counts).toEqual(counts({ found: 0 }));
      expect(catalog.records()).toHaveLength(1);
    });

    it('is back, with its entry, when it is where it was again', async () => {
      catalog.write('a.mkv');
      await catalog.scan();
      const before = catalog.record('a.mkv');
      catalog.remove('a.mkv');
      await catalog.scan();
      catalog.write('a.mkv');
      catalog.touch('a.mkv', (before?.mtimeMs ?? 0) / 1000);

      const report = await catalog.scan();

      expect(report.counts).toEqual(counts({ found: 1, returned: 1 }));
      expect(catalog.record('a.mkv')).toMatchObject({ id: before?.id, missingSince: null });
    });

    it('keeps its entry when it is found later at another path', async () => {
      withoutFileIds();
      catalog.write('a.mkv', 'the film');
      await catalog.scan();
      const before = catalog.record('a.mkv');
      catalog.remove('a.mkv');
      await catalog.scan();
      catalog.write('restored/a.mkv', 'the film');

      const report = await catalog.scan();

      expect(report.counts).toEqual(counts({ found: 1, moved: 1 }));
      expect(catalog.records()).toEqual([
        { ...before, relPath: 'restored/a.mkv', mtimeMs: expect.any(Number) as number },
      ]);
    });

    it('leaves no entry behind when another copy of it is still on disk', async () => {
      catalog.write('a.mkv', 'same');
      catalog.write('copy.mkv', 'same');
      await catalog.scan();
      catalog.remove('copy.mkv');

      const report = await catalog.scan();

      expect(report.counts).toEqual(counts({ found: 1, unchanged: 1, moved: 1 }));
      expect(catalog.records().map((file) => file.relPath)).toEqual(['a.mkv']);
    });
  });

  describe('a file that cannot be read', () => {
    it('is listed as unreadable, the scan going on, and is read by the next scan', async () => {
      catalog.write('bad.mkv');
      catalog.write('good.mkv');
      catalog.disk.signatureOf = (filePath, size) =>
        filePath.endsWith('bad.mkv')
          ? Promise.reject(new Error('EIO: i/o error, read'))
          : DISK.signatureOf(filePath, size);

      const report = await catalog.scan();

      expect(report.outcome).toBe('done');
      expect(report.counts).toEqual(counts({ found: 2, added: 2, unreadable: 1 }));
      expect(report.problems).toEqual([{ path: 'bad.mkv', message: 'EIO: i/o error, read' }]);
      expect(catalog.summaries().map(({ name, state }) => [name, state])).toEqual([
        ['bad.mkv', 'unreadable'],
        ['good.mkv', 'present'],
      ]);

      catalog.disk.signatureOf = DISK.signatureOf;
      await catalog.scan();

      expect(catalog.summaries().map(({ name, state }) => [name, state])).toEqual([
        ['bad.mkv', 'present'],
        ['good.mkv', 'present'],
      ]);
    });

    it('keeps the signature it had when it was read before', async () => {
      catalog.write('film.mkv');
      await catalog.scan();
      const before = catalog.record('film.mkv');
      catalog.touch('film.mkv', 1_900_000_000);
      catalog.disk.signatureOf = () => Promise.reject(new Error('EIO'));

      const report = await catalog.scan();

      expect(report.counts).toEqual(counts({ found: 1, unreadable: 1 }));
      expect(catalog.record('film.mkv')).toEqual(before);
    });
  });

  describe('a folder that may not be the one scanned before', () => {
    const fill = (count: number): void => {
      for (let index = 0; index < count; index++) {
        catalog.write(`film ${String(index).padStart(2, '0')}.mkv`);
      }
    };

    it('holds the scan when most of its files are not there, and writes nothing', async () => {
      fill(24);
      await catalog.scan();
      for (let index = 0; index < 20; index++) {
        catalog.remove(`film ${String(index).padStart(2, '0')}.mkv`);
      }

      const report = await catalog.scan();

      expect(report).toMatchObject({ outcome: 'held', hold: 'mostly-missing' });
      expect(report.counts).toEqual(counts({ found: 4, unchanged: 4, missing: 20 }));
      expect(catalog.records().filter((file) => file.missingSince !== null)).toEqual([]);
      expect(catalog.roots.lastScan(catalog.root.id)).toEqual(report);
    });

    it('marks them missing once the scan is confirmed', async () => {
      fill(24);
      await catalog.scan();
      for (let index = 0; index < 20; index++) {
        catalog.remove(`film ${String(index).padStart(2, '0')}.mkv`);
      }

      const report = await catalog.scan({ force: true });

      expect(report).toMatchObject({ outcome: 'done', hold: null });
      expect(report.counts).toEqual(counts({ found: 4, unchanged: 4, missing: 20 }));
      expect(catalog.records().filter((file) => file.missingSince !== null)).toHaveLength(20);
    });

    it('does not hold the scan when the files were moved within the folder', async () => {
      fill(24);
      await catalog.scan();
      for (let index = 0; index < 24; index++) {
        const name = `film ${String(index).padStart(2, '0')}.mkv`;
        catalog.move(name, `sorted/${name}`);
      }

      const report = await catalog.scan();

      expect(report.outcome).toBe('done');
      expect(report.counts).toEqual(counts({ found: 24, moved: 24 }));
    });

    it('does not hold the scan of a small folder', async () => {
      fill(3);
      await catalog.scan();
      catalog.remove('film 00.mkv');
      catalog.remove('film 01.mkv');

      const report = await catalog.scan();

      expect(report.outcome).toBe('done');
      expect(report.counts.missing).toBe(2);
    });

    it('holds the scan when the folder is on another disk than before', async () => {
      catalog.write('a.mkv');
      await catalog.scan();
      catalog.disk.volumeOf = () => Promise.resolve('another disk');
      catalog.remove('a.mkv');

      const report = await catalog.scan();

      expect(report).toMatchObject({ outcome: 'held', hold: 'other-volume' });
      expect(catalog.record('a.mkv')?.missingSince).toBeNull();
    });

    it('takes the new disk for the folder once the scan is confirmed', async () => {
      withoutFileIds();
      catalog.write('a.mkv');
      await catalog.scan();
      const before = catalog.record('a.mkv');
      catalog.disk.volumeOf = () => Promise.resolve('another disk');
      catalog.move('a.mkv', 'moved/a.mkv');

      const forced = await catalog.scan({ force: true });
      const next = await catalog.scan();

      expect(forced.counts).toEqual(counts({ found: 1, moved: 1 }));
      expect(catalog.record('moved/a.mkv')?.id).toBe(before?.id);
      expect(catalog.roots.get(catalog.root.id)?.volume).toBe('another disk');
      expect(next.outcome).toBe('done');
    });

    it('never holds the first scan of a folder', async () => {
      fill(2);

      const report = await catalog.scan();

      expect(report.outcome).toBe('done');
      expect(catalog.roots.get(catalog.root.id)?.volume).toEqual(expect.any(String));
    });
  });

  describe('a scan that is stopped', () => {
    it('keeps what it read, and leaves the files it did not reach as they were', async () => {
      catalog.write('gone.mkv');
      await catalog.scan();
      // Written before removing `gone.mkv`: Linux can reuse a freed inode immediately, and with
      // the same 1 KiB size and close mtime the scan would see the new file as a rename.
      for (let index = 1; index <= 6; index++) {
        catalog.write(`new ${index}.mkv`);
      }
      catalog.remove('gone.mkv');
      const controller = new AbortController();
      catalog.disk.signatureOf = async (filePath, size) => {
        const signature = await DISK.signatureOf(filePath, size);
        controller.abort();
        return signature;
      };

      const report = await catalog.scan({ signal: controller.signal });

      expect(report.outcome).toBe('canceled');
      expect(report.counts).toEqual(counts({ found: 6, added: 4 }));
      expect(catalog.records().map((file) => [file.relPath, file.missingSince])).toEqual([
        ['gone.mkv', null],
        ['new 1.mkv', null],
        ['new 2.mkv', null],
        ['new 3.mkv', null],
        ['new 4.mkv', null],
      ]);
    });

    it('reports nothing done when it is stopped while listing', async () => {
      catalog.write('a.mkv');
      const controller = new AbortController();
      controller.abort();

      const report = await catalog.scan({ signal: controller.signal });

      expect(report).toMatchObject({ outcome: 'canceled', counts: NO_COUNTS });
      expect(catalog.records()).toEqual([]);
    });
  });

  it('says how far it is', async () => {
    catalog.write('a.mkv');
    catalog.write('b.mkv');

    await catalog.scan();

    const rootId = catalog.root.id;
    expect(catalog.progress).toEqual([
      { rootId, phase: 'listing', done: 0, total: 0 },
      { rootId, phase: 'reading', done: 0, total: 2 },
      { rootId, phase: 'reading', done: 1, total: 2 },
      { rootId, phase: 'saving', done: 0, total: 0 },
    ]);
  });
});
