import type { ScanCounts } from '@shared/model';
import { NO_COUNTS } from '@shared/model';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TestCatalogue } from '../testing/test-catalogue';
import { createTestCatalogue } from '../testing/test-catalogue';
import { DISK, RootUnreachableError } from './scanner';

describe('scan', () => {
  let catalogue: TestCatalogue;

  const counts = (changes: Partial<ScanCounts>): ScanCounts => ({ ...NO_COUNTS, ...changes });
  /** Has the scans read files as on a volume without file ids (FAT, exFAT, some shares). */
  const withoutFileIds = (): void => {
    catalogue.disk.listVideoFiles = async (root, signal) =>
      (await DISK.listVideoFiles(root, signal)).map((file) => ({ ...file, fileId: null }));
  };
  /** Watches which files the scans open. */
  const watchReads = (): ReturnType<typeof vi.fn<typeof DISK.signatureOf>> => {
    const read = vi.fn(DISK.signatureOf);
    catalogue.disk.signatureOf = read;
    return read;
  };

  beforeEach(() => {
    catalogue = createTestCatalogue();
  });

  afterEach(() => {
    catalogue.dispose();
  });

  describe('listing', () => {
    it('lists the video files below the folder, at any depth', async () => {
      catalogue.write('Cold Harbor (1996).mkv');
      catalogue.write('Vance, Martin/[Vance, Martin - 1988] Morning Fog.mkv');
      catalogue.write('Vance, Martin/notes.txt');
      catalogue.write('Vance, Martin/poster.jpg');

      const report = await catalogue.scan();

      expect(report.outcome).toBe('done');
      expect(report.counts).toEqual(counts({ found: 2, added: 2 }));
      expect(catalogue.records().map((file) => file.relPath)).toEqual([
        'Cold Harbor (1996).mkv',
        'Vance, Martin/[Vance, Martin - 1988] Morning Fog.mkv',
      ]);
      expect(
        catalogue.summaries().map(({ dir, name, ext, state }) => [dir, name, ext, state]),
      ).toEqual([
        ['Vance, Martin', '[Vance, Martin - 1988] Morning Fog.mkv', 'mkv', 'present'],
        ['', 'Cold Harbor (1996).mkv', 'mkv', 'present'],
      ]);
    });

    it('does not enter tool folders or hidden folders, and passes over empty files', async () => {
      catalogue.write('film.mkv');
      catalogue.write('node_modules/pkg/clip.mp4');
      catalogue.write('.cache/other.mkv');
      catalogue.write('$RECYCLE.BIN/gone.avi');
      writeFileSync(path.join(catalogue.root.path, 'empty.mkv'), '');

      const report = await catalogue.scan();

      expect(report.counts.found).toBe(1);
      expect(catalogue.records().map((file) => file.relPath)).toEqual(['film.mkv']);
    });

    it('lists a .ts file only when it is a transport stream, not TypeScript source', async () => {
      catalogue.write('src/app.component.ts', 'export class AppComponent {}');
      const stream = Buffer.alloc(188 * 4);
      for (let packet = 0; packet < 4; packet++) {
        stream[packet * 188] = 0x47;
      }
      mkdirSync(path.join(catalogue.root.path, 'tv'));
      writeFileSync(path.join(catalogue.root.path, 'tv', 'recording.ts'), stream);

      await catalogue.scan();

      expect(catalogue.records().map((file) => file.relPath)).toEqual(['tv/recording.ts']);
    });

    it('refuses to scan a folder that is not there, changing nothing', async () => {
      catalogue.write('film.mkv');
      await catalogue.scan();
      catalogue.disk.isDirectory = () => Promise.resolve(false);

      await expect(catalogue.scan()).rejects.toBeInstanceOf(RootUnreachableError);

      expect(catalogue.record('film.mkv')?.missingSince).toBeNull();
    });
  });

  describe('a second scan', () => {
    it('does not open a file that is where it was, with the size and date it had', async () => {
      catalogue.write('a.mkv');
      catalogue.write('b.mkv');
      await catalogue.scan();
      const read = watchReads();

      const report = await catalogue.scan();

      expect(report.counts).toEqual(counts({ found: 2, unchanged: 2 }));
      expect(read).not.toHaveBeenCalled();
    });

    it('adds the files that are new, and says which are copies', async () => {
      catalogue.write('a.mkv', 'same content');
      await catalogue.scan();
      catalogue.write('copy of a.mkv', 'same content');
      catalogue.write('b.mkv');

      const report = await catalogue.scan();

      expect(report.counts).toEqual(counts({ found: 3, unchanged: 1, added: 2, duplicates: 1 }));
      expect(catalogue.summaries().map(({ name, duplicate }) => [name, duplicate])).toEqual([
        ['a.mkv', true],
        ['b.mkv', false],
        ['copy of a.mkv', true],
      ]);
    });

    it('keeps the entry of a file whose content changed at the same path', async () => {
      catalogue.write('film.mkv', 'the old rip');
      await catalogue.scan();
      const before = catalogue.record('film.mkv');
      catalogue.write('film.mkv', 'a better rip');
      catalogue.touch('film.mkv', 1_900_000_000);

      const report = await catalogue.scan();

      const after = catalogue.record('film.mkv');
      expect(report.counts).toEqual(counts({ found: 1, changed: 1 }));
      expect(after?.id).toBe(before?.id);
      expect(after?.signature).not.toBe(before?.signature);
    });

    it('reads a file whose date changed, and finds it unchanged', async () => {
      catalogue.write('film.mkv');
      await catalogue.scan();
      const before = catalogue.record('film.mkv');
      catalogue.touch('film.mkv', 1_900_000_000);
      const read = watchReads();

      const report = await catalogue.scan();

      expect(report.counts).toEqual(counts({ found: 1, unchanged: 1 }));
      expect(read).toHaveBeenCalledTimes(1);
      expect(catalogue.record('film.mkv')).toEqual({ ...before, mtimeMs: 1_900_000_000_000 });
    });
  });

  describe('a renamed or moved file', () => {
    it('keeps its entry, without being opened, on a volume with file ids', async () => {
      catalogue.write('Glass.City.1986.Final.Cut.mkv');
      await catalogue.scan();
      const before = catalogue.record('Glass.City.1986.Final.Cut.mkv');
      // Volumes without file ids take the other way, tested below.
      if ((before?.fileId ?? null) === null) {
        return;
      }
      catalogue.move('Glass.City.1986.Final.Cut.mkv', 'Halvorsen, Nora/Glass City (1986).mkv');
      const read = watchReads();

      const report = await catalogue.scan();

      expect(report.counts).toEqual(counts({ found: 1, moved: 1 }));
      expect(read).not.toHaveBeenCalled();
      expect(catalogue.records()).toEqual([
        { ...before, relPath: 'Halvorsen, Nora/Glass City (1986).mkv' },
      ]);
      expect(catalogue.summaries()[0]).toMatchObject({
        dir: 'Halvorsen, Nora',
        name: 'Glass City (1986).mkv',
      });
    });

    it('keeps its entry by its signature where there are no file ids', async () => {
      withoutFileIds();
      catalogue.write('a.mkv');
      catalogue.write('b.mkv');
      await catalogue.scan();
      const before = catalogue.record('a.mkv');
      catalogue.move('a.mkv', 'elsewhere/renamed.mkv');

      const report = await catalogue.scan();

      expect(report.counts).toEqual(counts({ found: 2, unchanged: 1, moved: 1 }));
      expect(catalogue.record('elsewhere/renamed.mkv')?.id).toBe(before?.id);
      expect(catalogue.records()).toHaveLength(2);
    });

    it('keeps its entry when its date changed on the way', async () => {
      catalogue.write('a.mkv');
      await catalogue.scan();
      const before = catalogue.record('a.mkv');
      catalogue.move('a.mkv', 'b.mkv');
      catalogue.touch('b.mkv', 1_900_000_000);

      const report = await catalogue.scan();

      expect(report.counts).toEqual(counts({ found: 1, moved: 1 }));
      expect(catalogue.record('b.mkv')?.id).toBe(before?.id);
    });

    it('gives each of two identical files that moved the entry whose path ends like its own', async () => {
      withoutFileIds();
      catalogue.write('one/intro.mkv', 'same');
      catalogue.write('two/intro.mkv', 'same');
      await catalogue.scan();
      const one = catalogue.record('one/intro.mkv');
      const two = catalogue.record('two/intro.mkv');
      catalogue.move('one/intro.mkv', 'archive/one/intro.mkv');
      catalogue.move('two/intro.mkv', 'archive/two/intro.mkv');

      const report = await catalogue.scan();

      expect(report.counts.moved).toBe(2);
      expect(catalogue.record('archive/one/intro.mkv')?.id).toBe(one?.id);
      expect(catalogue.record('archive/two/intro.mkv')?.id).toBe(two?.id);
    });

    it('keeps its entry when it moved to another listed folder that is scanned first', async () => {
      const series = catalogue.addRoot('series');
      catalogue.write('special.mkv');
      await catalogue.scan();
      const before = catalogue.record('special.mkv');
      catalogue.move('special.mkv', 'Show/special.mkv', { to: series });

      const there = await catalogue.scan({ root: series });
      const here = await catalogue.scan();

      expect(there.counts).toEqual(counts({ found: 1, moved: 1 }));
      expect(here.counts).toEqual(counts({ found: 0 }));
      expect(catalogue.records()).toEqual([]);
      expect(catalogue.record('Show/special.mkv', series)?.id).toBe(before?.id);
    });

    it('keeps its entry when it moved to another listed folder that is scanned last', async () => {
      const series = catalogue.addRoot('series');
      catalogue.write('special.mkv');
      await catalogue.scan();
      const before = catalogue.record('special.mkv');
      catalogue.move('special.mkv', 'Show/special.mkv', { to: series });

      const here = await catalogue.scan();
      const there = await catalogue.scan({ root: series });

      expect(here.counts).toEqual(counts({ found: 0, missing: 1 }));
      expect(there.counts).toEqual(counts({ found: 1, moved: 1 }));
      expect(catalogue.records()).toEqual([]);
      expect(catalogue.record('Show/special.mkv', series)).toMatchObject({
        id: before?.id,
        missingSince: null,
      });
    });

    it('is one entry again once the folder it left, unplugged at first, is scanned', async () => {
      const series = catalogue.addRoot('series');
      catalogue.write('special.mkv');
      await catalogue.scan();
      catalogue.move('special.mkv', 'special.mkv', { to: series });
      // The folder it left cannot be reached: nothing says whether the file is still there.
      const reachable = catalogue.disk.isDirectory;
      catalogue.disk.isDirectory = (dir) =>
        dir === catalogue.root.path ? Promise.resolve(false) : reachable(dir);

      const there = await catalogue.scan({ root: series });

      expect(there.counts).toEqual(counts({ found: 1, added: 1, duplicates: 1 }));
      expect(catalogue.records()).toHaveLength(1);

      catalogue.disk.isDirectory = reachable;
      const here = await catalogue.scan();

      expect(here.counts).toEqual(counts({ found: 0, moved: 1 }));
      expect(catalogue.records()).toEqual([]);
      expect(catalogue.records(series)).toHaveLength(1);
    });
  });

  describe('a file that is no longer found', () => {
    it('stays in the catalogue, marked missing', async () => {
      catalogue.write('a.mkv');
      catalogue.write('b.mkv');
      await catalogue.scan();
      catalogue.remove('a.mkv');

      const report = await catalogue.scan();

      expect(report.counts).toEqual(counts({ found: 1, unchanged: 1, missing: 1 }));
      expect(catalogue.record('a.mkv')?.missingSince).toEqual(expect.any(Number));
      expect(catalogue.summaries().map(({ name, state }) => [name, state])).toEqual([
        ['a.mkv', 'missing'],
        ['b.mkv', 'present'],
      ]);
    });

    it('is not counted again by the scans that follow', async () => {
      catalogue.write('a.mkv');
      await catalogue.scan();
      catalogue.remove('a.mkv');
      await catalogue.scan();

      const report = await catalogue.scan();

      expect(report.counts).toEqual(counts({ found: 0 }));
      expect(catalogue.records()).toHaveLength(1);
    });

    it('is back, with its entry, when it is where it was again', async () => {
      catalogue.write('a.mkv');
      await catalogue.scan();
      const before = catalogue.record('a.mkv');
      catalogue.remove('a.mkv');
      await catalogue.scan();
      catalogue.write('a.mkv');
      catalogue.touch('a.mkv', (before?.mtimeMs ?? 0) / 1000);

      const report = await catalogue.scan();

      expect(report.counts).toEqual(counts({ found: 1, returned: 1 }));
      expect(catalogue.record('a.mkv')).toMatchObject({ id: before?.id, missingSince: null });
    });

    it('keeps its entry when it is found later at another path', async () => {
      withoutFileIds();
      catalogue.write('a.mkv', 'the film');
      await catalogue.scan();
      const before = catalogue.record('a.mkv');
      catalogue.remove('a.mkv');
      await catalogue.scan();
      catalogue.write('restored/a.mkv', 'the film');

      const report = await catalogue.scan();

      expect(report.counts).toEqual(counts({ found: 1, moved: 1 }));
      expect(catalogue.records()).toEqual([
        { ...before, relPath: 'restored/a.mkv', mtimeMs: expect.any(Number) as number },
      ]);
    });

    it('leaves no entry behind when another copy of it is still on disk', async () => {
      catalogue.write('a.mkv', 'same');
      catalogue.write('copy.mkv', 'same');
      await catalogue.scan();
      catalogue.remove('copy.mkv');

      const report = await catalogue.scan();

      expect(report.counts).toEqual(counts({ found: 1, unchanged: 1, moved: 1 }));
      expect(catalogue.records().map((file) => file.relPath)).toEqual(['a.mkv']);
    });
  });

  describe('a file that cannot be read', () => {
    it('is listed as unreadable, the scan going on, and is read by the next scan', async () => {
      catalogue.write('bad.mkv');
      catalogue.write('good.mkv');
      catalogue.disk.signatureOf = (filePath, size) =>
        filePath.endsWith('bad.mkv')
          ? Promise.reject(new Error('EIO: i/o error, read'))
          : DISK.signatureOf(filePath, size);

      const report = await catalogue.scan();

      expect(report.outcome).toBe('done');
      expect(report.counts).toEqual(counts({ found: 2, added: 2, unreadable: 1 }));
      expect(report.problems).toEqual([{ path: 'bad.mkv', message: 'EIO: i/o error, read' }]);
      expect(catalogue.summaries().map(({ name, state }) => [name, state])).toEqual([
        ['bad.mkv', 'unreadable'],
        ['good.mkv', 'present'],
      ]);

      catalogue.disk.signatureOf = DISK.signatureOf;
      await catalogue.scan();

      expect(catalogue.summaries().map(({ name, state }) => [name, state])).toEqual([
        ['bad.mkv', 'present'],
        ['good.mkv', 'present'],
      ]);
    });

    it('keeps the signature it had when it was read before', async () => {
      catalogue.write('film.mkv');
      await catalogue.scan();
      const before = catalogue.record('film.mkv');
      catalogue.touch('film.mkv', 1_900_000_000);
      catalogue.disk.signatureOf = () => Promise.reject(new Error('EIO'));

      const report = await catalogue.scan();

      expect(report.counts).toEqual(counts({ found: 1, unreadable: 1 }));
      expect(catalogue.record('film.mkv')).toEqual(before);
    });
  });

  describe('a folder that may not be the one scanned before', () => {
    const fill = (count: number): void => {
      for (let index = 0; index < count; index++) {
        catalogue.write(`film ${String(index).padStart(2, '0')}.mkv`);
      }
    };

    it('holds the scan when most of its files are not there, and writes nothing', async () => {
      fill(24);
      await catalogue.scan();
      for (let index = 0; index < 20; index++) {
        catalogue.remove(`film ${String(index).padStart(2, '0')}.mkv`);
      }

      const report = await catalogue.scan();

      expect(report).toMatchObject({ outcome: 'held', hold: 'mostly-missing' });
      expect(report.counts).toEqual(counts({ found: 4, unchanged: 4, missing: 20 }));
      expect(catalogue.records().filter((file) => file.missingSince !== null)).toEqual([]);
      expect(catalogue.roots.lastScan(catalogue.root.id)).toEqual(report);
    });

    it('marks them missing once the scan is confirmed', async () => {
      fill(24);
      await catalogue.scan();
      for (let index = 0; index < 20; index++) {
        catalogue.remove(`film ${String(index).padStart(2, '0')}.mkv`);
      }

      const report = await catalogue.scan({ force: true });

      expect(report).toMatchObject({ outcome: 'done', hold: null });
      expect(report.counts).toEqual(counts({ found: 4, unchanged: 4, missing: 20 }));
      expect(catalogue.records().filter((file) => file.missingSince !== null)).toHaveLength(20);
    });

    it('does not hold the scan when the files were moved within the folder', async () => {
      fill(24);
      await catalogue.scan();
      for (let index = 0; index < 24; index++) {
        const name = `film ${String(index).padStart(2, '0')}.mkv`;
        catalogue.move(name, `sorted/${name}`);
      }

      const report = await catalogue.scan();

      expect(report.outcome).toBe('done');
      expect(report.counts).toEqual(counts({ found: 24, moved: 24 }));
    });

    it('does not hold the scan of a small folder', async () => {
      fill(3);
      await catalogue.scan();
      catalogue.remove('film 00.mkv');
      catalogue.remove('film 01.mkv');

      const report = await catalogue.scan();

      expect(report.outcome).toBe('done');
      expect(report.counts.missing).toBe(2);
    });

    it('holds the scan when the folder is on another disk than before', async () => {
      catalogue.write('a.mkv');
      await catalogue.scan();
      catalogue.disk.volumeOf = () => Promise.resolve('another disk');
      catalogue.remove('a.mkv');

      const report = await catalogue.scan();

      expect(report).toMatchObject({ outcome: 'held', hold: 'other-volume' });
      expect(catalogue.record('a.mkv')?.missingSince).toBeNull();
    });

    it('takes the new disk for the folder once the scan is confirmed', async () => {
      withoutFileIds();
      catalogue.write('a.mkv');
      await catalogue.scan();
      const before = catalogue.record('a.mkv');
      catalogue.disk.volumeOf = () => Promise.resolve('another disk');
      catalogue.move('a.mkv', 'moved/a.mkv');

      const forced = await catalogue.scan({ force: true });
      const next = await catalogue.scan();

      expect(forced.counts).toEqual(counts({ found: 1, moved: 1 }));
      expect(catalogue.record('moved/a.mkv')?.id).toBe(before?.id);
      expect(catalogue.roots.get(catalogue.root.id)?.volume).toBe('another disk');
      expect(next.outcome).toBe('done');
    });

    it('never holds the first scan of a folder', async () => {
      fill(2);

      const report = await catalogue.scan();

      expect(report.outcome).toBe('done');
      expect(catalogue.roots.get(catalogue.root.id)?.volume).toEqual(expect.any(String));
    });
  });

  describe('a scan that is stopped', () => {
    it('keeps what it read, and leaves the files it did not reach as they were', async () => {
      catalogue.write('gone.mkv');
      await catalogue.scan();
      // Written before removing `gone.mkv`: Linux can reuse a freed inode immediately, and with
      // the same 1 KiB size and close mtime the scan would see the new file as a rename.
      catalogue.write('new 1.mkv');
      catalogue.write('new 2.mkv');
      catalogue.write('new 3.mkv');
      catalogue.remove('gone.mkv');
      const controller = new AbortController();
      catalogue.disk.signatureOf = async (filePath, size) => {
        const signature = await DISK.signatureOf(filePath, size);
        controller.abort();
        return signature;
      };

      const report = await catalogue.scan({ signal: controller.signal });

      expect(report.outcome).toBe('cancelled');
      expect(report.counts).toEqual(counts({ found: 3, added: 1 }));
      expect(catalogue.records().map((file) => [file.relPath, file.missingSince])).toEqual([
        ['gone.mkv', null],
        ['new 1.mkv', null],
      ]);
    });

    it('reports nothing done when it is stopped while listing', async () => {
      catalogue.write('a.mkv');
      const controller = new AbortController();
      controller.abort();

      const report = await catalogue.scan({ signal: controller.signal });

      expect(report).toMatchObject({ outcome: 'cancelled', counts: NO_COUNTS });
      expect(catalogue.records()).toEqual([]);
    });
  });

  it('says how far it is', async () => {
    catalogue.write('a.mkv');
    catalogue.write('b.mkv');

    await catalogue.scan();

    const rootId = catalogue.root.id;
    expect(catalogue.progress).toEqual([
      { rootId, phase: 'listing', done: 0, total: 0 },
      { rootId, phase: 'reading', done: 0, total: 2 },
      { rootId, phase: 'reading', done: 1, total: 2 },
      { rootId, phase: 'saving', done: 0, total: 0 },
    ]);
  });
});
