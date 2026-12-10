import type { Channel, RpcMessage } from '@sg/electron-kit/shared';
import { RpcClient } from '@sg/electron-kit/shared';
import type { LibraryStatus, PersonSummary, TitleSummary } from '@shared/model';
import type { LibraryApi, LibraryEvents } from '@shared/worker-api';
import Database from 'better-sqlite3';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Library } from './library';
import type { Fetch } from './lookup/tmdb';
import type { MediaInfo } from './probe/probe';
import { ProbeTransientError, ProbeUnavailableError } from './probe/probe';
import type { Disk } from './scan/scanner';
import { DISK } from './scan/scanner';
import { FakeTmdb, GOOD_KEY, HARBOR_STREET, MORNING_FOG } from './testing/fake-tmdb';
import { makeTempDir, removeTempDir } from './testing/temp-dir';

/** What the scans of these tests read of every file, in place of ffprobe. */
const MEDIA: MediaInfo = { durationMs: 5_400_000, width: 1920, height: 1080, videoCodec: 'h264' };
/** Longer than `vi.waitFor`'s 1 s: the disk is slow when the machine is busy. */
const WAIT = { timeout: 10_000 };

/** Two ends of a message channel in memory; messages arrive on a later microtask, as on a port. */
function channelPair(): readonly [Channel, Channel] {
  const handlers: [Set<(message: RpcMessage) => void>, Set<(message: RpcMessage) => void>] = [
    new Set(),
    new Set(),
  ];
  const end = (own: 0 | 1): Channel => ({
    send: (message) => {
      queueMicrotask(() => {
        handlers[own === 0 ? 1 : 0].forEach((handler) => {
          handler(message);
        });
      });
    },
    listen: (handler) => {
      handlers[own].add(handler);
      return () => handlers[own].delete(handler);
    },
  });
  return [end(0), end(1)];
}

describe('Library', () => {
  let dir: string;
  let dataDir: string;
  let films: string;
  let disk: { -readonly [K in keyof Disk]: Disk[K] };
  let library: Library;
  let client: RpcClient<LibraryApi, LibraryEvents>;
  let statuses: LibraryStatus[];
  let events: string[];
  let tmdb: FakeTmdb;
  let fetchImpl: Fetch;
  /** How long lookups of many films waited, each time, in ms: in these tests no wait takes time. */
  let waits: number[];
  /** What happens while lookups of many films wait, when a test says. */
  let whileWaiting: (() => Promise<unknown>) | null;

  const write = (relPath: string, content = relPath): void => {
    const target = path.join(films, relPath);
    mkdirSync(path.dirname(target), { recursive: true });
    writeFileSync(target, content.padEnd(1024, '.'));
  };
  const open = (): void => {
    library = new Library({
      dataDir,
      appVersion: 'test',
      disk,
      fetch: (url, init) => fetchImpl(url, init),
      wait: async (ms) => {
        waits.push(ms);
        await whileWaiting?.();
      },
    });
    const [here, there] = channelPair();
    library.attachRenderer(there);
    client = new RpcClient<LibraryApi, LibraryEvents>(here);
    statuses = [];
    events = [];
    client.on('status', (status) => {
      statuses.push(status);
      events.push('status');
    });
    client.on('filesChanged', () => events.push('filesChanged'));
    client.on('rootsChanged', () => events.push('rootsChanged'));
    client.on('titlesChanged', () => events.push('titlesChanged'));
  };
  /** The names a search finds, in order. */
  const find = async (query: string): Promise<string[]> => {
    const { ids } = await client.call('search', {
      query,
      sort: { field: 'name', direction: 'asc' },
    });
    const files = await client.call('getFiles', Array.from(ids));
    return Array.from(ids, (id) => files.find((file) => file.id === id)?.name ?? '?');
  };

  beforeEach(() => {
    dir = makeTempDir('library');
    dataDir = path.join(dir, 'data');
    films = path.join(dir, 'films');
    mkdirSync(films);
    disk = { ...DISK, probe: () => Promise.resolve(MEDIA) };
    tmdb = new FakeTmdb();
    fetchImpl = tmdb.fetch;
    waits = [];
    whileWaiting = null;
    open();
  });

  afterEach(async () => {
    await library.close();
    removeTempDir(dir);
  });

  it('lists a folder without reading it', async () => {
    write('Cold Harbor (1996).mkv');

    const root = await client.call('addRoot', films + path.sep, 'films');

    expect(root).toEqual({
      id: root.id,
      path: films,
      kind: 'films',
      online: true,
      fileCount: 0,
      missingCount: 0,
      lastScan: null,
    });
    expect(await client.call('listRoots')).toEqual([root]);
    expect(await find('')).toEqual([]);
    expect(events).toEqual(['rootsChanged']);
  });

  it('refuses a folder that is not one, is listed already, or holds or lies in a listed one', async () => {
    mkdirSync(path.join(films, 'Classics'));
    await client.call('addRoot', films, 'films');

    await expect(client.call('addRoot', path.join(dir, 'nothing'), 'films')).rejects.toThrow(
      'Not a folder that can be read',
    );
    await expect(client.call('addRoot', films, 'films')).rejects.toThrow('already listed');
    // A folder of series cannot lie in one of films either: each file is of one kind.
    await expect(client.call('addRoot', path.join(films, 'Classics'), 'series')).rejects.toThrow(
      'hold each other',
    );
    await expect(client.call('addRoot', dir, 'films')).rejects.toThrow('hold each other');
    await expect(client.call('addRoot', dir, 'music' as never)).rejects.toThrow(
      'Not a kind of folder',
    );
    expect(await client.call('listRoots')).toHaveLength(1);
  });

  it('scans a folder when asked, and then finds its files', async () => {
    write('Halvorsen, Nora/Glass City (1986).mkv');
    write('Cold Harbor (1996).mkv');
    const root = await client.call('addRoot', films, 'films');
    events.length = 0;

    const report = await client.call('scanRoot', root.id);

    expect(report).toMatchObject({ rootId: root.id, outcome: 'done' });
    expect(report.counts).toMatchObject({ found: 2, added: 2 });
    expect(await find('')).toEqual(['Cold Harbor (1996).mkv', 'Glass City (1986).mkv']);
    expect(await find('nora')).toEqual(['Glass City (1986).mkv']);
    expect(await client.call('listRoots')).toEqual([{ ...root, fileCount: 2, lastScan: report }]);
    expect(statuses[0]?.scan).toEqual({ rootId: root.id, phase: 'listing', done: 0, total: 0 });
    expect(statuses.at(-1)).toEqual({
      scan: null,
      rescan: null,
      changes: { films: null, series: null },
      lastRescan: { films: null, series: null },
      fileCount: 2,
      missingCount: 0,
      titleCount: 2,
      showCount: 0,
      probeUnavailable: false,
      lookupReady: false,
      lookups: null,
      lastLookups: null,
    });
    expect(events.slice(-4)).toEqual(['rootsChanged', 'titlesChanged', 'filesChanged', 'status']);
  });

  it('runs one scan at a time, and stops it when asked', async () => {
    for (const letter of ['a', 'b', 'c', 'd', 'e', 'f']) {
      write(`${letter}.mkv`);
    }
    const root = await client.call('addRoot', films, 'films');
    const reading = Promise.withResolvers<undefined>();
    const proceed = Promise.withResolvers<undefined>();
    disk.signatureOf = async (filePath, size) => {
      reading.resolve(undefined);
      await proceed.promise;
      return DISK.signatureOf(filePath, size);
    };

    const first = client.call('scanRoot', root.id);
    await reading.promise;

    await expect(client.call('scanRoot', root.id)).rejects.toThrow('already running');
    await expect(client.call('removeRoot', root.id)).rejects.toThrow('Stop the scan first');
    expect((await client.call('getStatus')).scan).toMatchObject({ phase: 'reading', total: 6 });

    await client.call('cancelScan');
    proceed.resolve(undefined);

    expect(await first).toMatchObject({ outcome: 'canceled', counts: { added: 4 } });
    expect((await client.call('getStatus')).scan).toBeNull();
    expect((await client.call('scanRoot', root.id)).outcome).toBe('done');
  });

  it('says why a folder that cannot be reached is not scanned', async () => {
    const root = await client.call('addRoot', films, 'films');
    rmSync(films, { recursive: true });

    await expect(client.call('scanRoot', root.id)).rejects.toThrow('Cannot reach the folder');
    expect((await client.call('listRoots'))[0]).toMatchObject({ online: false });
    expect((await client.call('getStatus')).scan).toBeNull();
  });

  it('takes a folder off the list with its files, touching nothing on disk', async () => {
    write('a.mkv');
    const root = await client.call('addRoot', films, 'films');
    await client.call('scanRoot', root.id);

    await client.call('removeRoot', root.id);

    expect(await client.call('listRoots')).toEqual([]);
    expect(await find('')).toEqual([]);
    expect(existsSync(path.join(films, 'a.mkv'))).toBe(true);
  });

  it('gives the main process the path of a file that is on disk, and of no other', async () => {
    write('sub/a.mkv');
    const root = await client.call('addRoot', films, 'films');
    await client.call('scanRoot', root.id);
    const { ids } = await client.call('search', {
      query: '',
      sort: { field: 'name', direction: 'asc' },
    });
    const id = ids[0] ?? 0;

    expect(await library.hostHandlers.resolvePath(id)).toBe(path.join(films, 'sub', 'a.mkv'));
    expect(await library.hostHandlers.resolvePath(id + 1)).toBeNull();

    rmSync(path.join(films, 'sub', 'a.mkv'));

    expect(await library.hostHandlers.resolvePath(id)).toBeNull();
  });

  it('takes a frame of a file when asked, in its own data, once for every copy of it', async () => {
    write('Cold Harbor (1996).mkv', 'harbor');
    write('Copies/Cold Harbor (1996).mkv', 'harbor');
    write('Amber Road (1997).mkv');
    const root = await client.call('addRoot', films, 'films');
    await client.call('scanRoot', root.id);
    const files = async () => {
      const { ids } = await client.call('search', {
        query: '',
        sort: { field: 'name', direction: 'asc' },
      });
      return client.call('getFiles', Array.from(ids));
    };
    const [amber, harbor, copy] = await files();
    const asked: [string, number | null][] = [];
    disk.frame = (filePath, durationMs) => {
      asked.push([filePath, durationMs]);
      return Promise.resolve(Uint8Array.of(0xff, 0xd8, 0xff, 0xd9));
    };
    expect([amber?.name, harbor?.dir, copy?.dir]).toEqual(['Amber Road (1997).mkv', '', 'Copies']);
    expect(amber?.frame).toBeNull();

    const frame = await client.call('takeFrame', harbor?.id ?? 0);

    // A tenth of the way in, which the renderer of frames works out: it is given the length.
    expect(asked).toEqual([[path.join(films, 'Cold Harbor (1996).mkv'), MEDIA.durationMs]]);
    expect(readdirSync(path.join(dataDir, 'frames'))).toEqual([frame]);
    expect((await files()).map((file) => file.frame)).toEqual([null, frame, frame]);
    // The copy has the frame already: it is not taken again.
    expect(await client.call('takeFrame', copy?.id ?? 0)).toBe(frame);
    expect(asked).toHaveLength(1);
    expect(readdirSync(films).sort()).toEqual([
      'Amber Road (1997).mkv',
      'Cold Harbor (1996).mkv',
      'Copies',
    ]);

    rmSync(path.join(films, 'Amber Road (1997).mkv'));
    await client.call('scanRoot', root.id);
    await expect(client.call('takeFrame', amber?.id ?? 0)).rejects.toThrow('not on disk');
    await expect(client.call('takeFrame', 9999)).rejects.toThrow('no longer in the catalog');

    // The frame goes once no file of the catalog has its content, when the app starts again.
    library.start();
    expect(readdirSync(path.join(dataDir, 'frames'))).toEqual([frame]);
    await client.call('removeRoot', root.id);
    await library.close();
    open();
    library.start();
    // Windows lists a deleted file until whoever still has it open (an antivirus reading the new
    // frame) lets go of it.
    await vi.waitFor(() => {
      expect(readdirSync(path.join(dataDir, 'frames'))).toEqual([]);
    }, WAIT);
  });

  it('says why no frame of a file can be taken', async () => {
    write('Cold Harbor (1996).mkv');
    const root = await client.call('addRoot', films, 'films');
    await client.call('scanRoot', root.id);
    const { ids } = await client.call('search', {
      query: '',
      sort: { field: 'name', direction: 'asc' },
    });
    disk.frame = () => Promise.reject(new Error('Cannot read a frame of this file.'));

    await expect(client.call('takeFrame', ids[0] ?? 0)).rejects.toThrow(
      'Cannot read a frame of this file.',
    );
    expect(existsSync(path.join(dataDir, 'frames'))).toBe(false);
  });

  it('remembers the sort order and the view, and passes over what makes no sense', async () => {
    expect(await client.call('getSettings')).toEqual({
      sort: { field: 'name', direction: 'asc' },
      titleSort: { field: 'name', direction: 'asc' },
      titleView: 'details',
      lookupLanguage: 'en-US',
      checkAtLaunch: true,
    });

    await client.call('updateSettings', { checkAtLaunch: false });
    await client.call('updateSettings', { sort: { field: 'size', direction: 'desc' } });
    await client.call('updateSettings', { titleSort: { field: 'year', direction: 'desc' } });
    await client.call('updateSettings', { titleView: 'grid' });
    await client.call('updateSettings', {
      sort: { field: 'color', direction: 'up' } as never,
      titleSort: { field: 'size', direction: 'asc' } as never,
      titleView: 'carousel' as never,
    });
    await library.close();
    open();

    expect(await client.call('getSettings')).toEqual({
      sort: { field: 'size', direction: 'desc' },
      titleSort: { field: 'year', direction: 'desc' },
      titleView: 'grid',
      lookupLanguage: 'en-US',
      checkAtLaunch: false,
    });
  });

  it('copies the catalog once a day when it is opened, once it lists a folder', async () => {
    const backupsDir = path.join(dataDir, 'backups');
    library.start();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(existsSync(backupsDir)).toBe(false);

    await client.call('addRoot', films, 'films');
    library.start();
    await vi.waitFor(() => {
      expect(existsSync(backupsDir)).toBe(true);
      expect(readdirSync(backupsDir)).toHaveLength(1);
    }, WAIT);

    library.start();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(readdirSync(backupsDir)).toHaveLength(1);
  });

  it('cancels a scheduled daily backup when closed before it runs', async () => {
    await client.call('addRoot', films, 'films');
    library.start();
    await library.close();
    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(existsSync(path.join(dataDir, 'backups'))).toBe(false);
  });

  it('keeps the catalog from one launch to the next', async () => {
    write('a.mkv');
    const root = await client.call('addRoot', films, 'films');
    await client.call('scanRoot', root.id);
    await library.close();

    open();

    expect(await find('')).toEqual(['a.mkv']);
    expect((await client.call('listRoots'))[0]).toMatchObject({ fileCount: 1 });
  });

  describe('films', () => {
    /** The films a search finds, in order. */
    const films$ = async (query = ''): Promise<TitleSummary[]> => {
      const { ids } = await client.call('searchTitles', {
        query,
        sort: { field: 'name', direction: 'asc' },
      });
      const rows = await client.call('getTitles', Array.from(ids), query);
      return Array.from(ids, (id) => rows.find((row) => row.id === id)).filter(
        (row) => row !== undefined,
      );
    };
    const named = async (query = ''): Promise<string[]> =>
      (await films$(query)).map((film) => `${film.name} (${film.year ?? '-'})`);
    const film = async (name: string): Promise<TitleSummary> => {
      const found = (await films$()).find((each) => each.name === name);
      if (found === undefined) {
        throw new Error(`No film is called ${name}`);
      }
      return found;
    };
    const scanned = async (): Promise<number> => {
      const [root] = await client.call('listRoots');
      const id = root?.id ?? (await client.call('addRoot', films, 'films')).id;
      await client.call('scanRoot', id);
      return id;
    };

    it('proposes a film for each file a scan lists, and reads how long it runs', async () => {
      write('Vance, Martin/[Vance, Martin - 1988] Morning Fog.mkv');
      write('Quick Draw - 2001.mkv');
      write('Quick Draw - 2001.mp4');
      write('Shadow Bridge (1999)/Shadow Bridge (1999) DC (1080p BluRay x265 10bit GROUP).mkv');
      write('Shadow Bridge (1999)/Featurettes/Opening.mkv');

      await scanned();

      expect(await films$()).toEqual([
        expect.objectContaining({
          name: 'Morning Fog',
          year: 1988,
          status: 'proposed',
          directors: 'Martin Vance',
          copies: 1,
          extras: 0,
          durationMs: 5_400_000,
          availability: 'present',
        }),
        expect.objectContaining({ name: 'Quick Draw', year: 2001, copies: 2, directors: '' }),
        expect.objectContaining({ name: 'Shadow Bridge', year: 1999, copies: 1, extras: 1 }),
      ]);
      const detail = await client.call('getTitle', (await film('Shadow Bridge')).id);
      expect(detail).toMatchObject({
        name: 'Shadow Bridge',
        nameSource: 'file',
        yearSource: 'file',
      });
      expect(detail?.files.map(({ file, extra, version }) => [file.name, extra, version])).toEqual([
        [
          'Shadow Bridge (1999) DC (1080p BluRay x265 10bit GROUP).mkv',
          false,
          "Director's Cut 1080p BluRay",
        ],
        ['Opening.mkv', true, ''],
      ]);
      expect(detail?.files[0]?.file).toMatchObject({
        durationMs: 5_400_000,
        height: 1080,
        titleName: 'Shadow Bridge',
      });
      expect((await client.call('getStatus')).titleCount).toBe(3);
    });

    it('gives a later copy to the film it is a copy of, and changes nothing else of it', async () => {
      write('Cold Harbor - 1996.mp4');
      await scanned();
      const harbor = await film('Cold Harbor');
      await client.call('updateTitle', harbor.id, { name: 'Cold Harbor!', note: 'Mine' });

      write('Cold.Harbor.1996.1080p.BluRay.x264-GROUP.mkv');
      await scanned();

      expect(await named()).toEqual(['Cold Harbor! (1996)']);
      // The name the film had is still how its copies find it.
      expect(await client.call('getTitle', harbor.id)).toMatchObject({
        name: 'Cold Harbor!',
        nameSource: 'user',
        note: 'Mine',
        status: 'confirmed',
      });
      expect((await film('Cold Harbor!')).copies).toBe(2);
    });

    it('finds films by title, year, director, actor and character', async () => {
      write('Vance, Martin/[Vance, Martin - 1988] Morning Fog.mkv');
      write('Vance, Martin/[Vance, Martin - 1991] Paper Harbor.mkv');
      write('Halvorsen, Nora/Iron.Tide.1991.Directors.Cut.1080p.BluRay.H264.AAC-GROUP.mp4');
      await scanned();
      const morning = await film('Morning Fog');
      await client.call('setCredits', morning.id, [
        { role: 'director', name: ' Martin  Vance ', character: 'ignored' },
        { role: 'actor', name: 'Martin Vance', character: 'Arthur Bell' },
        { role: 'actor', name: 'Claire Bennett', character: 'Clara Moss' },
        { role: 'actor', name: 'claire bennett', character: 'twice' },
        { role: 'actor', name: '  ', character: 'nobody' },
      ]);

      expect(await named('MORNING')).toEqual(['Morning Fog (1988)']);
      expect(await named('1991')).toEqual(['Iron Tide (1991)', 'Paper Harbor (1991)']);
      expect(await named('year:1980-1990')).toEqual(['Morning Fog (1988)']);
      expect(await named('director:vance')).toEqual(['Morning Fog (1988)', 'Paper Harbor (1991)']);
      expect(await named('director:"martin vance" -paper')).toEqual(['Morning Fog (1988)']);
      expect(await named('actor:bennett')).toEqual(['Morning Fog (1988)']);
      expect(await named('character:arthur')).toEqual(['Morning Fog (1988)']);
      expect(await named('title:iron')).toEqual(['Iron Tide (1991)']);
      // A word is looked for in the folders of the files too: `Halvorsen, Nora`.
      expect(await named('nora')).toEqual(['Iron Tide (1991)']);
      expect(await named('is:confirmed')).toEqual(['Morning Fog (1988)']);
      expect(await named('is:proposed -iron')).toEqual(['Paper Harbor (1991)']);
      expect((await films$('bell'))[0]?.match).toBe('Martin Vance as Arthur Bell');
      expect((await films$('morning'))[0]?.match).toBeNull();
      expect((await client.call('getTitle', morning.id))?.credits).toEqual([
        { role: 'director', name: 'Martin Vance', character: '' },
        { role: 'actor', name: 'Martin Vance', character: 'Arthur Bell' },
        { role: 'actor', name: 'Claire Bennett', character: 'Clara Moss' },
      ]);
      expect(await client.call('suggestPeople', 'BENN')).toEqual(['Claire Bennett']);
      expect(await client.call('suggestPeople', 'e')).toEqual(['Martin Vance', 'Claire Bennett']);
    });

    it('puts the films named as typed before those found otherwise', async () => {
      write('Lantern - 1984.mkv');
      write('Lanterns - 1989.mkv');
      write('Valley of Lanterns - 2012.mkv');
      write('Cold Harbor - 1996.mkv');
      await scanned();
      await client.call('setCredits', (await film('Cold Harbor')).id, [
        { role: 'actor', name: 'Owen Brooks', character: 'A lantern in the dark' },
      ]);

      expect(await named('lantern')).toEqual([
        'Lantern (1984)',
        'Lanterns (1989)',
        'Valley of Lanterns (2012)',
        'Cold Harbor (1996)',
      ]);
    });

    it('keeps what the user types of a film', async () => {
      write('au bord du lac.avi');
      await scanned();
      const { id } = await film('Au Bord Du Lac');
      events.length = 0;

      await client.call('updateTitle', id, {
        name: ' Au bord du lac ',
        year: 1982,
        originalName: 'Au bord du lac',
        otherNames: ['By the Lake', ' ', 'by the lake'],
        seen: true,
        rating: 4,
        note: 'Delacroix, Moreau',
      });
      await client.call('updateTitle', id, { name: '  ', year: 12, rating: 9 });

      expect(await client.call('getTitle', id)).toMatchObject({
        name: 'Au bord du lac',
        nameSource: 'user',
        year: 1982,
        yearSource: 'user',
        // Its own name is not one of its other names.
        originalName: '',
        otherNames: ['By the Lake'],
        status: 'confirmed',
        seen: true,
        rating: 4,
        note: 'Delacroix, Moreau',
      });
      expect(await named('lake is:seen rating:4')).toEqual(['Au bord du lac (1982)']);
      expect(await named('rating:5')).toEqual([]);
      expect(events).toContain('titlesChanged');
    });

    it('moves a file to another film, or to a film of its own', async () => {
      write('Red Dust - 2010.avi');
      write('Red Dust - 2011.mp4');
      await scanned();
      expect(await named()).toEqual(['Red Dust (2010)', 'Red Dust (2011)']);
      const [first, second] = await films$();
      const fileId = (await client.call('getTitle', second?.id ?? 0))?.files[0]?.file.id ?? 0;

      expect(await client.call('moveFile', fileId, second?.id ?? 0, first?.id ?? 0)).toBe(
        first?.id,
      );

      expect((await films$()).map((each) => each.copies)).toEqual([2, 0]);
      expect(await named('is:nofile')).toEqual(['Red Dust (2011)']);

      const own = await client.call('moveFile', fileId, first?.id ?? 0, null);

      expect(await client.call('getTitle', own)).toMatchObject({
        name: 'Red Dust',
        year: 2011,
        status: 'proposed',
      });
      await expect(client.call('moveFile', fileId, own, 999)).rejects.toThrow('no longer');
    });

    it('makes one film of two', async () => {
      write('Keller brothers/2010 - Red Dust.avi');
      write('Red Dust.2011.720p.BluRay.mkv');
      await scanned();
      const [first, second] = await films$();
      await client.call('setCredits', second?.id ?? 0, [
        { role: 'director', name: 'Paul Keller', character: '' },
      ]);
      await client.call('updateTitle', second?.id ?? 0, { seen: true, note: 'Remake' });

      await client.call('mergeTitles', second?.id ?? 0, first?.id ?? 0);

      expect(await films$()).toEqual([
        expect.objectContaining({
          id: first?.id,
          name: 'Red Dust',
          year: 2010,
          copies: 2,
          directors: 'Paul Keller',
          seen: true,
          status: 'confirmed',
        }),
      ]);
      expect((await client.call('getTitle', first?.id ?? 0))?.note).toBe('Remake');
      await expect(client.call('mergeTitles', 1, 1)).rejects.toThrow('cannot be made one');
    });

    it('says what a file is to its film', async () => {
      write('Film (2001)/Film (2001).mkv');
      write('Film (2001)/Film (2001) Trailer.mkv');
      await scanned();
      const { id } = await film('Film');
      const detail = await client.call('getTitle', id);
      const trailer = detail?.files.find((each) => each.extra)?.file.id ?? 0;

      await client.call('updateTitleFile', id, trailer, {
        extra: false,
        part: 2,
        version: ' VHS ',
      });

      expect((await client.call('getTitle', id))?.files[1]).toMatchObject({
        extra: false,
        part: 2,
        version: 'VHS',
      });
      expect((await film('Film')).copies).toBe(2);
      await expect(client.call('updateTitleFile', id, 999, { extra: true })).rejects.toThrow(
        'no longer a file',
      );
    });

    it('takes a film out and leaves its files, without proposing it again', async () => {
      write('GROUP.mp4');
      write('Cold Harbor - 1996.mkv');
      await scanned();

      await client.call('deleteTitle', (await film('GROUP')).id);
      await scanned();

      expect(await named()).toEqual(['Cold Harbor (1996)']);
      expect(await find('is:nofilm')).toEqual(['GROUP.mp4']);
      expect((await client.call('getStatus')).fileCount).toBe(2);
    });

    it('keeps the films of a folder taken off the list, and gives them their files back', async () => {
      write('Cold Harbor - 1996.mkv');
      const rootId = await scanned();
      const harbor = await film('Cold Harbor');
      await client.call('updateTitle', harbor.id, { note: 'Mercer and Brooks' });

      await client.call('removeRoot', rootId);

      expect(await films$()).toEqual([
        expect.objectContaining({ id: harbor.id, copies: 0, availability: 'none' }),
      ]);

      await scanned();

      expect(await films$()).toEqual([
        expect.objectContaining({ id: harbor.id, copies: 1, availability: 'present' }),
      ]);
      expect((await client.call('getTitle', harbor.id))?.note).toBe('Mercer and Brooks');
    });

    it('says that a film is missing when none of its copies is on disk', async () => {
      write('Cold Harbor - 1996.mkv');
      write('Linden.mkv');
      await scanned();

      rmSync(path.join(films, 'Cold Harbor - 1996.mkv'));
      await scanned();

      expect((await film('Cold Harbor')).availability).toBe('missing');
      expect(await named('is:missing')).toEqual(['Cold Harbor (1996)']);
    });

    it('lets the copy that stays carry on for the copy that went', async () => {
      write('Cold Harbor - 1996.mkv', 'same');
      write('copies/x.mkv', 'same');
      await scanned();
      const harbor = await film('Cold Harbor');
      const copyId = (await client.call('getTitle', harbor.id))?.files.find(
        (each) => each.file.name === 'x.mkv',
      )?.file.id;
      await client.call('moveFile', copyId ?? 0, harbor.id, null);

      rmSync(path.join(films, 'Cold Harbor - 1996.mkv'));
      await scanned();

      expect(
        (await client.call('getTitle', harbor.id))?.files.map((each) => each.file.name),
      ).toEqual(['x.mkv']);
    });

    it('proposes films at launch for a catalog that has files and no films yet', async () => {
      write('Cold Harbor - 1996.mkv');
      await scanned();
      await library.close();
      const db = new Database(path.join(dataDir, 'catalog.db'));
      db.exec('DELETE FROM title_text; DELETE FROM titles; UPDATE files SET proposed_at = NULL');
      db.close();

      open();
      library.start();

      await vi.waitFor(async () => {
        expect(await named()).toEqual(['Cold Harbor (1996)']);
      }, WAIT);
    });

    it('reads no running time without ffprobe, says so, and tries again at the next scan', async () => {
      disk.probe = () => Promise.reject(new ProbeUnavailableError());
      write('Cold Harbor - 1996.mkv');
      await scanned();

      expect(await client.call('getStatus')).toMatchObject({ probeUnavailable: true });
      expect((await film('Cold Harbor')).durationMs).toBeNull();

      disk.probe = () => Promise.resolve(MEDIA);
      await scanned();

      expect(await client.call('getStatus')).toMatchObject({ probeUnavailable: false });
      expect((await film('Cold Harbor')).durationMs).toBe(5_400_000);
    });

    it('leaves a file that is no video without a running time, and does not read it again', async () => {
      let probes = 0;
      disk.probe = () => {
        probes++;
        return Promise.reject(new Error('Invalid data found when processing input'));
      };
      write('Cold Harbor - 1996.mkv');

      await scanned();
      await scanned();

      expect(probes).toBe(1);
      expect((await film('Cold Harbor')).durationMs).toBeNull();
      expect((await client.call('getStatus')).probeUnavailable).toBe(false);
    });

    it('retries probing on the next scan after a transient probe error', async () => {
      let probes = 0;
      disk.probe = () => {
        probes++;
        if (probes === 1) {
          return Promise.reject(new ProbeTransientError('ffprobe timed out'));
        }
        return Promise.resolve(MEDIA);
      };
      write('Cold Harbor - 1996.mkv');

      await scanned();
      expect((await film('Cold Harbor')).durationMs).toBeNull();

      await scanned();
      expect(probes).toBe(2);
      expect((await film('Cold Harbor')).durationMs).toBe(5_400_000);
    });

    it('adds the parts of a split copy up', async () => {
      write('Winter Creek (cd1).avi');
      write('Winter Creek (cd2).avi');
      await scanned();

      expect(await film('Winter Creek')).toMatchObject({ copies: 1, durationMs: 10_800_000 });
    });

    it('writes all of the catalog to a file', async () => {
      write('Vance, Martin/[Vance, Martin - 1988] Morning Fog.mkv');
      await scanned();
      const morning = await film('Morning Fog');
      await client.call('setCredits', morning.id, [
        { role: 'director', name: 'Martin Vance', character: '' },
        { role: 'actor', name: 'Claire Bennett', character: 'Clara Moss' },
      ]);
      await client.call('updateTitle', morning.id, { otherNames: ['Brume du matin'], rating: 5 });
      const target = path.join(dir, 'export.json');

      const summary = await library.hostHandlers.exportCatalog(target);

      expect(summary).toEqual({ path: target, titles: 1, shows: 0, files: 1 });
      expect(existsSync(`${target}.part`)).toBe(false);
      const written = JSON.parse(readFileSync(target, 'utf8')) as Record<string, unknown>;
      expect(written).toMatchObject({
        format: 'videodb-catalog',
        version: 1,
        folders: [{ path: films }],
        files: [
          {
            path: 'Vance, Martin/[Vance, Martin - 1988] Morning Fog.mkv',
            size: 1024,
            durationMs: 5_400_000,
            missingSince: null,
          },
        ],
        films: [
          {
            name: 'Morning Fog',
            year: 1988,
            otherNames: ['Brume du matin'],
            status: 'confirmed',
            rating: 5,
            sources: { name: 'file', year: 'file' },
            directors: [{ name: 'Martin Vance', source: 'file' }],
            cast: [{ name: 'Claire Bennett', character: 'Clara Moss', source: 'user' }],
            files: [{ extra: false, part: null, version: '' }],
          },
        ],
      });
    });

    describe('looked up on TMDb', () => {
      const posters = (): string[] =>
        existsSync(path.join(dataDir, 'posters')) ? readdirSync(path.join(dataDir, 'posters')) : [];
      /** A catalog with Morning Fog in it, as a scan proposes it, and a key for lookups. */
      const morningFog = async (
        name = '[Vance, Martin - 1988] Morning Fog.mkv',
      ): Promise<number> => {
        write(name);
        await scanned();
        await library.hostHandlers.setLookupKey(GOOD_KEY);
        tmdb.search = () => [MORNING_FOG.found];
        tmdb.films = { 4120: MORNING_FOG.film };
        return (await films$())[0]?.id ?? 0;
      };

      it('looks nothing up without a key, and sends nothing', async () => {
        write('Cold Harbor - 1996.mkv');
        await scanned();
        const { id } = await film('Cold Harbor');

        await expect(client.call('findMatches', id)).rejects.toThrow('needs a key for TMDb');
        await expect(client.call('applyMatch', id, 4100, false)).rejects.toThrow('needs a key');

        expect((await client.call('getStatus')).lookupReady).toBe(false);
        expect(tmdb.requests).toEqual([]);
      });

      it('checks a key with TMDb, and is ready once it is given one', async () => {
        expect(await library.hostHandlers.checkLookupKey('mistyped')).toBe(
          'TMDb refused the key. Check it in Settings.',
        );
        expect(await library.hostHandlers.checkLookupKey(` ${GOOD_KEY} `)).toBeNull();
        expect(tmdb.sent()).toEqual([
          'api.themoviedb.org/3/configuration',
          'api.themoviedb.org/3/configuration',
        ]);
        events.length = 0;

        await library.hostHandlers.setLookupKey(GOOD_KEY);
        await Promise.resolve();

        expect((await client.call('getStatus')).lookupReady).toBe(true);
        expect(events).toContain('status');

        await library.hostHandlers.setLookupKey(null);
        expect((await client.call('getStatus')).lookupReady).toBe(false);
      });

      it('sends the name and the year of the film, and nothing else of the catalog', async () => {
        const id = await morningFog();
        await client.call('updateTitle', id, { note: 'Private note', seen: true });

        const candidates = await client.call('findMatches', id);

        expect(tmdb.sent()).toEqual([
          'api.themoviedb.org/3/search/movie?query=Morning Fog&year=1988&language=en-US&include_adult=true&page=1',
          'image.tmdb.org/t/p/w92/morning-fog.jpg',
        ]);
        expect(candidates).toEqual([
          {
            tmdbId: 4120,
            title: 'Morning Fog',
            originalTitle: 'Morning Fog',
            year: 1988,
            overview: 'A quiet ferryman meets a painter while waiting out a storm.',
            poster: `data:image/jpeg;base64,${Buffer.from('picture of /t/p/w92/morning-fog.jpg').toString('base64')}`,
          },
        ]);
      });

      it('searches by what the user typed instead, and by the name alone when the year finds nothing', async () => {
        const id = await morningFog();
        tmdb.search = (parameters) => (parameters['year'] === undefined ? [MORNING_FOG.found] : []);
        tmdb.noPictures = true;

        const candidates = await client.call('findMatches', id, {
          name: ' Mornin Fog ',
          year: 1989,
        });

        expect(tmdb.sent()).toEqual([
          'api.themoviedb.org/3/search/movie?query=Mornin Fog&year=1989&language=en-US&include_adult=true&page=1',
          'api.themoviedb.org/3/search/movie?query=Mornin Fog&language=en-US&include_adult=true&page=1',
          'image.tmdb.org/t/p/w92/morning-fog.jpg',
        ]);
        expect(candidates).toEqual([expect.objectContaining({ tmdbId: 4120, poster: null })]);
        expect(await client.call('findMatches', id, { name: '  ', year: null })).toEqual([]);
      });

      it('gives the film what TMDb knows of it, and its poster', async () => {
        const id = await morningFog('morning-fog.mkv');
        expect((await client.call('getTitle', id))?.name).toBe('Morning-Fog');
        events.length = 0;

        await client.call('applyMatch', id, 4120, false);

        expect(tmdb.sent()).toEqual([
          'api.themoviedb.org/3/movie/4120?language=en-US&append_to_response=credits%2Ctranslations',
          'image.tmdb.org/t/p/w342/morning-fog.jpg',
        ]);
        const detail = await client.call('getTitle', id);
        expect(detail).toMatchObject({
          // The same name, spelled as TMDb spells it.
          name: 'Morning Fog',
          nameSource: 'tmdb',
          year: 1988,
          yearSource: 'tmdb',
          status: 'confirmed',
          originalName: '',
          otherNames: [],
          tmdbId: 4120,
          imdbId: 'tt0104120',
          runtimeMin: 98,
          poster: `${id}.jpg`,
          credits: [
            { role: 'director', name: 'Martin Vance', character: '' },
            { role: 'actor', name: 'Martin Vance', character: 'Arthur Bell' },
            { role: 'actor', name: 'Claire Bennett', character: 'Clara Moss' },
            { role: 'actor', name: 'Paul Mercer', character: 'Leo' },
          ],
        });
        expect(detail?.lookedUpAt).toBeGreaterThan(0);
        expect(readFileSync(path.join(dataDir, 'posters', `${id}.jpg`), 'utf8')).toBe(
          'picture of /t/p/w342/morning-fog.jpg',
        );
        expect(posters()).toEqual([`${id}.jpg`]);
        // The grid of films shows the poster too.
        expect(await film('Morning Fog')).toMatchObject({
          poster: `${id}.jpg`,
          lookedUpAt: detail?.lookedUpAt,
        });
        expect(await named('actor:bennett is:lookedup')).toEqual(['Morning Fog (1988)']);
        expect(events).toContain('titlesChanged');
      });

      it('keeps what the user typed: a name, a year, the cast', async () => {
        const id = await morningFog();
        await client.call('updateTitle', id, { name: 'Morning Fog (my copy)', year: 1989 });
        await client.call('setCredits', id, [
          { role: 'director', name: 'Martin Vance', character: '' },
          { role: 'actor', name: 'Claire Bennett', character: 'Clara' },
        ]);

        await client.call('applyMatch', id, 4120, false);

        expect(await client.call('getTitle', id)).toMatchObject({
          name: 'Morning Fog (my copy)',
          nameSource: 'user',
          year: 1989,
          yearSource: 'user',
          // What TMDb calls it is one of the names it is found by.
          originalName: 'Morning Fog',
          otherNames: [],
          credits: [
            { role: 'director', name: 'Martin Vance', character: '' },
            { role: 'actor', name: 'Claire Bennett', character: 'Clara' },
          ],
          tmdbId: 4120,
        });
        expect(await named('title:"morning fog"')).toEqual(['Morning Fog (my copy) (1989)']);
      });

      it('keeps the name of a film whose title TMDb gives in another language, unless asked to rename', async () => {
        write("Les Nuits d'argent - 1964 - Henri Delacroix.mkv");
        await scanned();
        await library.hostHandlers.setLookupKey(GOOD_KEY);
        const { id } = await film("Les Nuits d'argent");
        tmdb.films = {
          25400: {
            id: 25400,
            title: 'Silver Nights',
            original_title: "Les Nuits d'argent",
            release_date: '1964-11-27',
            credits: { crew: [{ id: 77, name: 'Henri Delacroix', job: 'Director' }] },
          },
        };

        await client.call('applyMatch', id, 25400, false);

        expect(await client.call('getTitle', id)).toMatchObject({
          name: "Les Nuits d'argent",
          nameSource: 'file',
          originalName: '',
          otherNames: ['Silver Nights'],
          poster: null,
        });

        await client.call('applyMatch', id, 25400, true);

        expect(await client.call('getTitle', id)).toMatchObject({
          name: 'Silver Nights',
          nameSource: 'tmdb',
          originalName: "Les Nuits d'argent",
          otherNames: [],
        });
        expect(await named('nuits')).toEqual(['Silver Nights (1964)']);
      });

      it('asks TMDb in English, until the user chooses another language', async () => {
        expect((await client.call('getSettings')).lookupLanguage).toBe('en-US');
        const id = await morningFog();

        await client.call('findMatches', id);
        expect(tmdb.sent()[0]).toContain('language=en-US');

        await client.call('updateSettings', { lookupLanguage: 'de-DE' });
        await client.call('updateSettings', { lookupLanguage: 'xx-XX' as never });
        await client.call('applyMatch', id, 4120, false);

        expect(tmdb.sent()[0]).toContain('language=de-DE');
        // Its title in German, which is the language asked for; none in English differs.
        expect((await client.call('getTitle', id))?.otherNames).toEqual(['Morgennebel']);
      });

      it('replaces what an earlier lookup gave, and keeps the poster when a new one cannot be had', async () => {
        const id = await morningFog();
        await client.call('applyMatch', id, 4120, false);
        tmdb.films = {
          4120: {
            ...MORNING_FOG.film,
            runtime: 99,
            credits: {
              cast: [{ id: 6102, name: 'Claire Bennett', character: 'Clara' }],
              crew: [],
            },
          },
        };
        tmdb.noPictures = true;

        await client.call('applyMatch', id, 4120, false);

        expect(await client.call('getTitle', id)).toMatchObject({
          runtimeMin: 99,
          poster: `${id}.jpg`,
          credits: [
            // TMDb names no director now: the one there was stays.
            { role: 'director', name: 'Martin Vance', character: '' },
            { role: 'actor', name: 'Claire Bennett', character: 'Clara' },
          ],
        });
        expect(posters()).toEqual([`${id}.jpg`]);
      });

      it('says why a lookup failed, and changes nothing', async () => {
        const id = await morningFog();
        tmdb.offline = true;

        await expect(client.call('findMatches', id)).rejects.toThrow('Cannot reach TMDb');
        await expect(client.call('applyMatch', id, 4120, false)).rejects.toThrow(
          'Cannot reach TMDb',
        );
        tmdb.offline = false;
        await expect(client.call('applyMatch', id, 1, false)).rejects.toThrow(
          'TMDb does not have this film',
        );

        expect(await client.call('getTitle', id)).toMatchObject({
          status: 'proposed',
          tmdbId: null,
          poster: null,
        });
      });

      it('deletes the poster of a film that is removed, and hands it over when two films are made one', async () => {
        const id = await morningFog();
        write('Morning Fog 1989.mkv');
        await scanned();
        const other = (await films$()).find((each) => each.id !== id)?.id ?? 0;
        await client.call('applyMatch', id, 4120, false);

        await client.call('mergeTitles', id, other);

        expect(await client.call('getTitle', other)).toMatchObject({
          poster: `${other}.jpg`,
          tmdbId: 4120,
          runtimeMin: 98,
        });
        expect(posters()).toEqual([`${other}.jpg`]);

        await client.call('deleteTitle', other);

        await vi.waitFor(() => {
          expect(posters()).toEqual([]);
        }, WAIT);
      });

      it('shows how long TMDb says a film runs while no copy was measured', async () => {
        disk.probe = () => Promise.reject(new ProbeUnavailableError());
        const id = await morningFog();
        expect((await film('Morning Fog')).durationMs).toBeNull();

        await client.call('applyMatch', id, 4120, false);

        expect((await film('Morning Fog')).durationMs).toBe(98 * 60_000);
      });

      it('writes what a lookup gave to the export', async () => {
        const id = await morningFog();
        await client.call('applyMatch', id, 4120, false);
        const target = path.join(dir, 'export.json');

        await library.hostHandlers.exportCatalog(target);

        const written = JSON.parse(readFileSync(target, 'utf8')) as { films: object[] };
        expect(written.films[0]).toMatchObject({
          tmdbId: 4120,
          imdbId: 'tt0104120',
          runtimeMin: 98,
          poster: `${id}.jpg`,
          sources: { name: 'file', year: 'tmdb' },
          directors: [{ name: 'Martin Vance', source: 'tmdb' }],
          cast: [
            { name: 'Martin Vance', character: 'Arthur Bell', source: 'tmdb' },
            { name: 'Claire Bennett', character: 'Clara Moss', source: 'tmdb' },
            { name: 'Paul Mercer', character: 'Leo', source: 'tmdb' },
          ],
        });
      });

      describe('many at once', () => {
        const SEARCHED = 'language=en-US&include_adult=true&page=1';
        /** What a search finds, by the title searched for. */
        const RESULTS: Readonly<Record<string, readonly unknown[]>> = {
          // Found by its title where it was made, in its year.
          'Amber Tide': [
            {
              id: 3480,
              title: 'Marée d’ambre',
              original_title: 'Amber Tide',
              release_date: '1984-05-25',
              poster_path: '/amber-tide.jpg',
            },
          ],
          // One film by exactly its title in its year, among others.
          'Morning Fog': [
            {
              ...MORNING_FOG.found,
              id: 9000,
              title: 'Morning Fog Live',
              original_title: 'Morning Fog Live',
              release_date: '1988-02-01',
            },
            MORNING_FOG.found,
          ],
          // Its title, a year off.
          'North Harbor': [
            {
              id: 780,
              title: 'North Harbor',
              original_title: 'North Harbor',
              release_date: '1986-06-25',
            },
          ],
          // Two films by its title in its year.
          'Quiet Crossing': [
            {
              id: 11401,
              title: 'Quiet Crossing',
              original_title: 'Quiet Crossing',
              release_date: '1992-12-19',
            },
            {
              id: 11402,
              title: 'Quiet Crossing',
              original_title: 'Quiet Crossing',
              release_date: '1992-05-01',
            },
          ],
        };

        /** Six films, as a scan proposes them, and a key for lookups; their ids, by name. */
        const catalog = async (): Promise<number[]> => {
          for (const name of [
            'Amber Tide (1984).mkv',
            'Morning Fog (1988).mkv',
            'North Harbor (1987).mkv',
            'Quiet Crossing (1992).mkv',
            'Silver Bay (1996).mkv',
            'Winter Vale.mkv',
          ]) {
            write(name);
          }
          await scanned();
          await library.hostHandlers.setLookupKey(GOOD_KEY);
          tmdb.search = (parameters) => RESULTS[parameters['query'] ?? ''] ?? [];
          tmdb.films = {
            3480: {
              id: 3480,
              title: 'Marée d’ambre',
              original_title: 'Amber Tide',
              release_date: '1984-05-25',
              poster_path: '/amber-tide.jpg',
              credits: { crew: [{ id: 6201, name: 'Nora Halvorsen', job: 'Director' }] },
            },
            4120: MORNING_FOG.film,
            780: { id: 780, title: 'North Harbor', release_date: '1986-06-25' },
          };
          return (await films$()).map((each) => each.id);
        };
        const missOf = async (name: string): Promise<string | null | undefined> =>
          (await client.call('getTitle', (await film(name)).id))?.lookupMiss;

        it('gives each film the one film TMDb has by its title in its year, and lists the others to review', async () => {
          const ids = await catalog();
          expect(await client.call('planLookups', ids, 'film')).toEqual({
            titles: 6,
            withoutYear: 1,
          });
          expect(tmdb.requests).toEqual([]);
          statuses.length = 0;

          const report = await client.call('lookUpMany', ids, 'film');

          expect(tmdb.sent()).toEqual([
            `api.themoviedb.org/3/search/movie?query=Amber Tide&year=1984&${SEARCHED}`,
            'api.themoviedb.org/3/movie/3480?language=en-US&append_to_response=credits%2Ctranslations',
            'image.tmdb.org/t/p/w342/amber-tide.jpg',
            `api.themoviedb.org/3/search/movie?query=Morning Fog&year=1988&${SEARCHED}`,
            'api.themoviedb.org/3/movie/4120?language=en-US&append_to_response=credits%2Ctranslations',
            'image.tmdb.org/t/p/w342/morning-fog.jpg',
            `api.themoviedb.org/3/search/movie?query=North Harbor&year=1987&${SEARCHED}`,
            `api.themoviedb.org/3/search/movie?query=Quiet Crossing&year=1992&${SEARCHED}`,
            `api.themoviedb.org/3/search/movie?query=Silver Bay&year=1996&${SEARCHED}`,
          ]);
          expect(report).toMatchObject({
            outcome: 'done',
            done: 6,
            total: 6,
            matched: 2,
            missed: 4,
            failed: 0,
            error: null,
          });
          expect(waits).toEqual([150, 150, 150, 150, 150]);

          // Found: given what TMDb knows of it, and still proposed, as no one chose it.
          expect(await client.call('getTitle', (await film('Amber Tide')).id)).toMatchObject({
            name: 'Amber Tide',
            status: 'proposed',
            tmdbId: 3480,
            otherNames: ['Marée d’ambre'],
            credits: [{ role: 'director', name: 'Nora Halvorsen', character: '' }],
            lookupMiss: null,
          });
          expect(await named('is:lookedup is:proposed')).toEqual([
            'Amber Tide (1984)',
            'Morning Fog (1988)',
          ]);
          expect(await named('is:unmatched')).toEqual([
            'North Harbor (1987)',
            'Quiet Crossing (1992)',
            'Silver Bay (1996)',
            'Winter Vale (-)',
          ]);
          expect(await missOf('North Harbor')).toBe('no-exact');
          expect(await missOf('Quiet Crossing')).toBe('several');
          expect(await missOf('Silver Bay')).toBe('not-found');
          expect(await missOf('Winter Vale')).toBe('no-year');

          expect(statuses[0]?.lookups).toEqual({
            subject: 'film',
            done: 0,
            total: 6,
            matched: 0,
            missed: 0,
          });
          expect(statuses.map((status) => status.lookups?.done)).toContain(3);
          expect(statuses.at(-1)).toMatchObject({ lookups: null, lastLookups: report });
          expect(events).toContain('titlesChanged');

          // Those looked up are not again; the others are, but for the one without a year.
          expect(await client.call('planLookups', ids, 'film')).toEqual({
            titles: 4,
            withoutYear: 1,
          });
          await client.call('lookUpMany', ids, 'film');
          expect(tmdb.sent()).toHaveLength(3);
        });

        it('takes a film off the list to review once it is looked up by hand', async () => {
          const ids = await catalog();
          await client.call('lookUpMany', ids, 'film');
          const harbor = (await film('North Harbor')).id;

          await client.call('applyMatch', harbor, 780, false);

          expect(await client.call('getTitle', harbor)).toMatchObject({
            status: 'confirmed',
            tmdbId: 780,
            lookupMiss: null,
          });
          expect(await named('is:unmatched')).toEqual([
            'Quiet Crossing (1992)',
            'Silver Bay (1996)',
            'Winter Vale (-)',
          ]);
        });

        it('looks nothing up without a key, and sends nothing', async () => {
          const ids = await catalog();
          await library.hostHandlers.setLookupKey(null);

          await expect(client.call('lookUpMany', ids, 'film')).rejects.toThrow(
            'needs a key for TMDb',
          );

          expect(tmdb.requests).toEqual([]);
          expect(await named('is:unmatched')).toEqual([]);
        });

        it('asks again later when TMDb is asked too much, then stops and says why', async () => {
          const ids = await catalog();
          tmdb.failWith = 429;

          const report = await client.call('lookUpMany', ids, 'film');

          expect(waits).toEqual([5_000, 10_000, 15_000]);
          expect(tmdb.sent()).toHaveLength(4);
          expect(report).toMatchObject({
            outcome: 'failed',
            done: 0,
            total: 6,
            error: 'TMDb is asked too much right now. Try again in a moment.',
          });
          expect(await named('is:unmatched')).toEqual([]);
        });

        it('stops at once when TMDb refuses the key, and leaves a film it has no more', async () => {
          const ids = await catalog();
          // TMDb found Amber Tide, then does not have it.
          tmdb.films = { 4120: MORNING_FOG.film };
          await client.call('lookUpMany', ids.slice(0, 2), 'film');
          expect(await client.call('getTitle', ids[0] ?? 0)).toMatchObject({
            tmdbId: null,
            lookupMiss: null,
          });
          expect((await client.call('getStatus')).lastLookups).toMatchObject({
            outcome: 'done',
            matched: 1,
            failed: 1,
          });
          tmdb.sent();

          await library.hostHandlers.setLookupKey('mistyped');
          const report = await client.call('lookUpMany', ids, 'film');

          expect(tmdb.sent()).toHaveLength(1);
          expect(report).toMatchObject({
            outcome: 'failed',
            done: 0,
            error: 'TMDb refused the key. Check it in Settings.',
          });
        });

        it('looks up one lot at a time, and stops after the film under way when asked', async () => {
          const ids = await catalog();
          let refused: unknown = null;
          whileWaiting = async () => {
            refused = await client.call('lookUpMany', ids, 'film').catch((error: unknown) => error);
            await client.call('cancelLookups');
          };

          const report = await client.call('lookUpMany', ids, 'film');

          expect(String(refused)).toContain('Films are being looked up already.');
          expect(report).toMatchObject({ outcome: 'canceled', done: 1, total: 6, matched: 1 });
          expect(await named('is:lookedup')).toEqual(['Amber Tide (1984)']);
          expect(await named('is:unmatched')).toEqual([]);
        });
      });
    });

    describe('people', () => {
      /** The people a search finds, in order. */
      const people$ = async (query = ''): Promise<PersonSummary[]> => {
        const { ids } = await client.call('searchPeople', query);
        const rows = await client.call('getPeople', Array.from(ids));
        return Array.from(ids, (id) => rows.find((row) => row.id === id)).filter(
          (row) => row !== undefined,
        );
      };
      const names = async (query = ''): Promise<string[]> =>
        (await people$(query)).map((person) => person.name);
      const person = async (name: string): Promise<PersonSummary> => {
        const found = (await people$()).find((each) => each.name === name);
        if (found === undefined) {
          throw new Error(`Nobody is called ${name}`);
        }
        return found;
      };
      const credits = async (name: string): Promise<string[]> =>
        ((await client.call('getTitle', (await film(name)).id))?.credits ?? []).map(
          (credit) =>
            `${credit.role} ${credit.name}${credit.character === '' ? '' : ` as ${credit.character}`}`,
        );

      it('lists the people credited, by name, with how many films and shows they are in', async () => {
        write('Vance, Martin/[Vance, Martin - 1988] Morning Fog.mkv');
        write('Paper Harbor - 1991.mkv');
        await scanned();
        await client.call('setCredits', (await film('Paper Harbor')).id, [
          { role: 'director', name: 'Martin Vance', character: '' },
          { role: 'actor', name: 'Martin Vance', character: 'Paul' },
          { role: 'actor', name: 'Claire Bennett', character: 'Nora' },
        ]);

        expect(await people$()).toEqual([
          {
            id: expect.any(Number) as number,
            name: 'Claire Bennett',
            otherNames: [],
            directed: 0,
            played: 1,
            shows: 0,
            lookedUp: false,
          },
          expect.objectContaining({ name: 'Martin Vance', directed: 2, played: 1 }),
        ]);
        expect(await names('benn')).toEqual(['Claire Bennett']);
        expect(await names('-bennett')).toEqual(['Martin Vance']);
        expect(await names('"vance martin"')).toEqual([]);
        expect(await names('is:director')).toEqual(['Martin Vance']);
        expect(await names('is:actor -is:director')).toEqual(['Claire Bennett']);
        expect(await names('is:lookedup')).toEqual([]);
        expect(await client.call('getPerson', (await person('Martin Vance')).id)).toMatchObject({
          name: 'Martin Vance',
          credits: [
            { kind: 'film', name: 'Morning Fog', year: 1988, role: 'director', character: '' },
            { kind: 'film', name: 'Paper Harbor', year: 1991, role: 'director', character: '' },
            { kind: 'film', name: 'Paper Harbor', year: 1991, role: 'actor', character: 'Paul' },
          ],
        });
        expect(await client.call('getPerson', 9999)).toBeNull();
      });

      it('renames a person everywhere, and finds them by their other spellings too', async () => {
        write('Vance, Martin/[Vance, Martin - 1988] Morning Fog.mkv');
        await scanned();
        const { id } = await person('Martin Vance');
        events.length = 0;

        await client.call('updatePerson', id, {
          otherNames: ['Martin Oliver Vance', ' martin  vance ', '', 'MARTIN OLIVER VANCE'],
        });

        expect(events).toContain('titlesChanged');
        expect((await person('Martin Vance')).otherNames).toEqual(['Martin Oliver Vance']);
        expect(await names('oliver')).toEqual(['Martin Vance']);
        expect(await named('director:oliver')).toEqual(['Morning Fog (1988)']);
        expect(await client.call('suggestPeople', 'oliv')).toEqual(['Martin Vance']);

        // One of their other spellings is the name they are now known by: the two swap places.
        await client.call('updatePerson', id, { name: ' Martin  Oliver Vance ' });

        expect(await people$()).toEqual([
          expect.objectContaining({
            id,
            name: 'Martin Oliver Vance',
            otherNames: ['Martin Vance'],
          }),
        ]);
        expect(await credits('Morning Fog')).toEqual(['director Martin Oliver Vance']);
        expect((await film('Morning Fog')).directors).toBe('Martin Oliver Vance');
        expect(await named('director:"martin vance"')).toEqual(['Morning Fog (1988)']);

        await client.call('updatePerson', id, { name: '  ' });
        await client.call('updatePerson', id, { name: 'Martin Vance', otherNames: [] });

        expect(await people$()).toEqual([
          expect.objectContaining({ id, name: 'Martin Vance', otherNames: [] }),
        ]);
        expect(await named('director:oliver')).toEqual([]);
        await expect(client.call('updatePerson', 9999, { name: 'Nobody' })).rejects.toThrow(
          'no longer in the catalog',
        );
      });

      it('makes two people one, who is then credited by either name', async () => {
        write('Vance, Martin/[Vance, Martin - 1988] Morning Fog.mkv');
        write('Quiet Lantern - 1985.mkv');
        await scanned();
        await client.call('setCredits', (await film('Quiet Lantern')).id, [
          { role: 'director', name: 'Martin Vance', character: '' },
          { role: 'director', name: 'Vance, Martin', character: '' },
          { role: 'actor', name: 'Martin Vance', character: '' },
          { role: 'actor', name: 'Vance, Martin', character: 'Owen Ward' },
          { role: 'actor', name: 'Claire Bennett', character: 'Vera' },
        ]);
        expect(await names()).toEqual(['Claire Bennett', 'Martin Vance', 'Vance, Martin']);

        await client.call(
          'mergePeople',
          (await person('Vance, Martin')).id,
          (await person('Martin Vance')).id,
        );

        expect(await people$()).toEqual([
          expect.objectContaining({ name: 'Claire Bennett' }),
          expect.objectContaining({
            name: 'Martin Vance',
            otherNames: ['Vance, Martin'],
            directed: 2,
            played: 1,
          }),
        ]);
        // Credited once in each role, with who they play.
        expect(await credits('Quiet Lantern')).toEqual([
          'director Martin Vance',
          'actor Martin Vance as Owen Ward',
          'actor Claire Bennett as Vera',
        ]);
        expect(await named('director:"vance martin"')).toEqual([
          'Morning Fog (1988)',
          'Quiet Lantern (1985)',
        ]);
        expect(await client.call('suggestPeople', 'vance, m')).toEqual(['Martin Vance']);

        // Typed by another spelling, a credit is of the one person.
        write('Silver Orchard - 1994.mkv');
        await scanned();
        await client.call('setCredits', (await film('Silver Orchard')).id, [
          { role: 'director', name: 'VANCE, Martin', character: '' },
        ]);
        expect(await credits('Silver Orchard')).toEqual(['director Martin Vance']);
        expect(await names()).toEqual(['Claire Bennett', 'Martin Vance']);

        const { id } = await person('Martin Vance');
        await expect(client.call('mergePeople', id, id)).rejects.toThrow('themselves');
        await expect(client.call('mergePeople', 9999, id)).rejects.toThrow(
          'no longer in the catalog',
        );

        const target = path.join(dir, 'export.json');
        await library.hostHandlers.exportCatalog(target);
        const written = JSON.parse(readFileSync(target, 'utf8')) as Record<string, unknown>;
        expect(written['people']).toEqual([
          { name: 'Martin Vance', otherNames: ['Vance, Martin'], tmdbId: null },
        ]);
      });

      it('remembers who TMDb knows the people made one as, for later lookups', async () => {
        write('Morning Fog - 1988.mkv');
        await scanned();
        await library.hostHandlers.setLookupKey(GOOD_KEY);
        tmdb.films = { 4120: MORNING_FOG.film };
        const { id } = await film('Morning Fog');
        await client.call('applyMatch', id, 4120, false);
        expect(await names('is:lookedup')).toEqual([
          'Claire Bennett',
          'Martin Vance',
          'Paul Mercer',
        ]);

        // As if TMDb had two people for one.
        await client.call(
          'mergePeople',
          (await person('Paul Mercer')).id,
          (await person('Claire Bennett')).id,
        );
        await client.call('applyMatch', id, 4120, false);

        expect(await names()).toEqual(['Claire Bennett', 'Martin Vance']);
        expect(await person('Claire Bennett')).toMatchObject({
          otherNames: ['Paul Mercer'],
          lookedUp: true,
        });
        expect(await credits('Morning Fog')).toEqual([
          'director Martin Vance',
          'actor Martin Vance as Arthur Bell',
          'actor Claire Bennett as Clara Moss',
        ]);
      });

      it('identifies by a lookup a person typed by another spelling, who keeps their name', async () => {
        write('Morning Fog - 1988.mkv');
        write('Paper Harbor - 1991.mkv');
        await scanned();
        await client.call('setCredits', (await film('Paper Harbor')).id, [
          { role: 'director', name: 'M. Vance', character: '' },
        ]);
        const { id } = await person('M. Vance');
        await client.call('updatePerson', id, { otherNames: ['Martin Vance'] });
        await library.hostHandlers.setLookupKey(GOOD_KEY);
        tmdb.films = { 4120: MORNING_FOG.film };

        await client.call('applyMatch', (await film('Morning Fog')).id, 4120, false);

        expect(await person('M. Vance')).toMatchObject({ id, lookedUp: true, directed: 2 });
        expect(await credits('Morning Fog')).toContain('director M. Vance');
      });
    });
  });

  describe('folders of films and of series', () => {
    let series: string;
    let others: string;
    /** The folders the disk was asked to list, in order. */
    let listed: string[];

    const writeIn = (folder: string, relPath: string, content = relPath): void => {
      const target = path.join(folder, relPath);
      mkdirSync(path.dirname(target), { recursive: true });
      writeFileSync(target, content.padEnd(1024, '.'));
    };
    /** The names of the films a search finds, in order. */
    const names = async (query = ''): Promise<string[]> => {
      const { ids } = await client.call('searchTitles', {
        query,
        sort: { field: 'name', direction: 'asc' },
      });
      const rows = await client.call('getTitles', Array.from(ids), query);
      return Array.from(ids, (id) => rows.find((row) => row.id === id)?.name ?? '?');
    };

    beforeEach(() => {
      series = path.join(dir, 'series');
      others = path.join(dir, 'more films');
      mkdirSync(series);
      mkdirSync(others);
      listed = [];
      disk.listVideoFiles = (root, signal) => {
        listed.push(root);
        return DISK.listVideoFiles(root, signal);
      };
    });

    it('proposes films for the files of film folders only, and lists those of series folders', async () => {
      write('Cold Harbor (1996).mkv');
      writeIn(series, 'Dockside/Season 1/Dockside.S01E01.mkv');
      const filmsRoot = await client.call('addRoot', films, 'films');
      const seriesRoot = await client.call('addRoot', series, 'series');

      await client.call('scanRoot', filmsRoot.id);
      await client.call('scanRoot', seriesRoot.id);

      expect(await names()).toEqual(['Cold Harbor']);
      expect(await find('')).toEqual(['Cold Harbor (1996).mkv', 'Dockside.S01E01.mkv']);
      expect((await client.call('listRoots')).map((root) => root.kind)).toEqual([
        'films',
        'series',
      ]);
      // Proposing again, as each launch does, leaves the episodes alone.
      library.start();
      expect(await names()).toEqual(['Cold Harbor']);
    });

    it('rescans every film folder, one after the other, and no folder of series', async () => {
      write('Cold Harbor (1996).mkv');
      writeIn(others, 'Amber Tide (1984).mkv');
      writeIn(series, 'Dockside.S01E01.mkv');
      await client.call('addRoot', films, 'films');
      await client.call('addRoot', others, 'films');
      await client.call('addRoot', series, 'series');

      const report = await client.call('rescan', 'films');

      expect(listed).toEqual([films, others]);
      expect(report).toMatchObject({
        kind: 'films',
        outcome: 'done',
        counts: { found: 2, added: 2 },
        held: [],
        unreachable: [],
        newTitles: 2,
      });
      expect(await names()).toEqual(['Amber Tide', 'Cold Harbor']);
      expect(await find('')).toEqual(['Amber Tide (1984).mkv', 'Cold Harbor (1996).mkv']);
      const status = await client.call('getStatus');
      expect(status.lastRescan).toEqual({ films: report, series: null });
      expect(status.rescan).toBeNull();
      // While it ran, windows heard which folder of how many it was at.
      expect(statuses.map((each) => each.rescan)).toContainEqual({
        kind: 'films',
        folder: 2,
        folders: 2,
      });
    });

    it('finds with is:new what the last scan that found new files added', async () => {
      write('Cold Harbor (1996).mkv');
      await client.call('addRoot', films, 'films');
      expect(await names('is:new')).toEqual([]);

      await client.call('rescan', 'films');
      expect(await names('is:new')).toEqual(['Cold Harbor']);

      // Nothing new: what the rescan before added stays new.
      expect((await client.call('rescan', 'films')).newTitles).toBe(0);
      expect(await names('is:new')).toEqual(['Cold Harbor']);

      // A new film, and a new copy of a film that was there: both are new now.
      write('Amber Tide (1984).mkv');
      write('Cold Harbor 1996 1080p.mkv', 'another copy of Cold Harbor');
      expect((await client.call('rescan', 'films')).newTitles).toBe(2);
      expect(await names('is:new')).toEqual(['Amber Tide', 'Cold Harbor']);
    });

    it('passes over a film folder that cannot be reached, and says so', async () => {
      const unplugged = path.join(dir, 'unplugged');
      mkdirSync(unplugged);
      write('Cold Harbor (1996).mkv');
      await client.call('addRoot', films, 'films');
      await client.call('addRoot', unplugged, 'films');
      rmSync(unplugged, { recursive: true });

      const report = await client.call('rescan', 'films');

      expect(report).toMatchObject({
        outcome: 'done',
        unreachable: [unplugged],
        counts: { added: 1 },
      });
      expect(await names()).toEqual(['Cold Harbor']);
    });

    it('stops a rescan as a whole', async () => {
      write('Cold Harbor (1996).mkv');
      writeIn(others, 'Amber Tide (1984).mkv');
      await client.call('addRoot', films, 'films');
      await client.call('addRoot', others, 'films');

      const pending = client.call('rescan', 'films');
      await client.call('cancelScan');
      const report = await pending;

      expect(report.outcome).toBe('canceled');
      expect(listed).toEqual([films]);
      expect((await client.call('getStatus')).scan).toBeNull();
    });

    it('tells at launch what changed in the film folders, from their listing alone', async () => {
      write('Cold Harbor (1996).mkv');
      write('Amber Tide (1984).mkv');
      write('Linden (2007).mkv');
      write('Harbor Crossing (1986).mkv');
      writeIn(others, 'Northbound (2008).mkv');
      writeIn(series, 'Dockside.S01E01.mkv');
      const filmsRoot = await client.call('addRoot', films, 'films');
      const othersRoot = await client.call('addRoot', others, 'films');
      const seriesRoot = await client.call('addRoot', series, 'series');
      for (const root of [filmsRoot, othersRoot, seriesRoot]) {
        await client.call('scanRoot', root.id);
      }
      const unscanned = path.join(dir, 'unscanned');
      mkdirSync(unscanned);
      await client.call('addRoot', unscanned, 'films');

      write('Quiet Vale (1985).mkv');
      renameSync(path.join(films, 'Linden (2007).mkv'), path.join(films, 'Linden.2007.mkv'));
      rmSync(path.join(films, 'Harbor Crossing (1986).mkv'));
      write('Amber Tide (1984).mkv', 'Amber Tide, the director’s cut'.repeat(100));
      writeIn(series, 'Dockside.S01E02.mkv');
      rmSync(others, { recursive: true });
      listed = [];
      disk.signatureOf = () => Promise.reject(new Error('A check opens no file'));

      await library.checkAtLaunch();

      expect(listed).toEqual([films]);
      expect((await client.call('getStatus')).changes).toEqual({
        films: {
          kind: 'films',
          checkedAt: expect.any(Number) as number,
          added: 1,
          changed: 1,
          moved: 1,
          gone: 1,
          returned: 0,
          unreachable: 1,
          unscanned: 1,
        },
        series: null,
      });
      expect(await find('Linden')).toEqual(['Linden (2007).mkv']);

      // A scan makes what the check found out of date.
      disk.signatureOf = DISK.signatureOf;
      await client.call('rescan', 'films');
      expect((await client.call('getStatus')).changes.films).toBeNull();
    });

    it('lists nothing at launch when told not to', async () => {
      write('Cold Harbor (1996).mkv');
      const root = await client.call('addRoot', films, 'films');
      await client.call('scanRoot', root.id);
      await client.call('updateSettings', { checkAtLaunch: false });
      listed = [];

      await library.checkAtLaunch();

      expect(listed).toEqual([]);
      expect((await client.call('getStatus')).changes.films).toBeNull();
    });
  });

  describe('series', () => {
    let series: string;
    let seriesRootId: number;

    const writeShow = (relPath: string, content = relPath): void => {
      const target = path.join(series, relPath);
      mkdirSync(path.dirname(target), { recursive: true });
      writeFileSync(target, content.padEnd(1024, '.'));
    };
    const rescanned = async (): Promise<void> => {
      await client.call('rescan', 'series');
    };
    /** The shows a search finds, as `Name (episodes, seen)`, in order. */
    const shows = async (query = ''): Promise<string[]> => {
      const { ids } = await client.call('searchShows', {
        query,
        sort: { field: 'name', direction: 'asc' },
      });
      const rows = await client.call('getShows', Array.from(ids), query);
      return Array.from(ids, (id) => {
        const row = rows.find((each) => each.id === id);
        return row === undefined ? '?' : `${row.name} (${row.episodes}, ${row.seen})`;
      });
    };
    const showId = async (name: string): Promise<number> => {
      const { ids } = await client.call('searchShows', {
        query: `title:"${name}"`,
        sort: { field: 'name', direction: 'asc' },
      });
      const rows = await client.call('getShows', Array.from(ids), '');
      const id = rows.find((row) => row.name === name)?.id;
      if (id === undefined) {
        throw new Error(`No show ${name}`);
      }
      return id;
    };
    /** The episodes of a show as `S01E02 Title: file, file`. */
    const episodes = async (name: string): Promise<string[]> => {
      const show = await client.call('getShow', await showId(name));
      return (show?.episodes ?? []).map((episode) => {
        const season = episode.season === null ? '' : `S${String(episode.season).padStart(2, '0')}`;
        const number = episode.number === null ? '' : `E${String(episode.number).padStart(2, '0')}`;
        const files = episode.files.map(({ file, extra }) => `${extra ? '+' : ''}${file.name}`);
        const placed = `${season}${number}`;
        return `${episode.aired ?? (placed === '' ? '--' : placed)} ${episode.name}: ${files.join(', ')}`;
      });
    };

    beforeEach(async () => {
      series = path.join(dir, 'series');
      mkdirSync(series);
      seriesRootId = (await client.call('addRoot', series, 'series')).id;
    });

    it('proposes the shows of a series folder and their episodes, and no film', async () => {
      write('Cold Harbor (1996).mkv');
      await client.call('addRoot', films, 'films');
      writeShow('Dockside/Season 1/Dockside.S01E01.The.Shift.mkv');
      writeShow('Dockside/Season 1/Dockside.S01E02.The.Roster.720p.mkv');
      writeShow('Dockside/Season 1/Dockside - 1x02 - The Roster.avi');
      writeShow('Dockside/Extras/Making Dockside.mkv');
      writeShow('Harbor Street/Harbor Street - S05E20E21 - The Rainstorms.avi');

      await client.call('scanRoot', seriesRootId);

      expect(await shows()).toEqual(['Dockside (2, 0)', 'Harbor Street (2, 0)']);
      expect(await episodes('Dockside')).toEqual([
        'S01E01 The Shift: Dockside.S01E01.The.Shift.mkv',
        'S01E02 The Roster: Dockside - 1x02 - The Roster.avi, Dockside.S01E02.The.Roster.720p.mkv',
      ]);
      expect(await episodes('Harbor Street')).toEqual([
        'S05E20 The Rainstorms: Harbor Street - S05E20E21 - The Rainstorms.avi',
        'S05E21 The Rainstorms: Harbor Street - S05E20E21 - The Rainstorms.avi',
      ]);
      const dockside = await client.call('getShow', await showId('Dockside'));
      expect(dockside).toMatchObject({ status: 'proposed', nameSource: 'folder' });
      expect(dockside?.extras.map(({ file }) => file.name)).toEqual(['Making Dockside.mkv']);
      expect(dockside?.episodes[1]?.files[0]?.file).toMatchObject({
        titleKind: 'show',
        titleId: dockside?.id,
        titleName: 'Dockside · S01E02 The Roster',
      });
      const status = await client.call('getStatus');
      expect(status).toMatchObject({ titleCount: 0, showCount: 2 });
      // Proposing again, as each launch does, changes nothing.
      library.start();
      expect(await shows()).toEqual(['Dockside (2, 0)', 'Harbor Street (2, 0)']);
    });

    it('finds a show by its name, by an episode, and by what was seen of it', async () => {
      writeShow('Harbor Street/Harbor Street - S04E11 - The Wager.avi');
      writeShow('Harbor Street/Harbor Street - S04E12 - The Ferry.avi');
      writeShow('Dockside/Dockside.S01E01.mkv');
      await rescanned();

      expect(await shows('harbor')).toEqual(['Harbor Street (2, 0)']);
      expect(await shows('wager')).toEqual(['Harbor Street (2, 0)']);
      expect(await shows('harbor ferry')).toEqual(['Harbor Street (2, 0)']);
      expect(await shows('-wager')).toEqual(['Dockside (1, 0)']);
      const rows = await client.call('getShows', [await showId('Harbor Street')], 'wager');
      expect(rows[0]?.match).toBe('S04E11 The Wager');

      const harbor = await client.call('getShow', await showId('Harbor Street'));
      const [wager, ferry] = harbor?.episodes ?? [];
      await client.call('setEpisodesSeen', [wager?.id ?? 0], true);
      expect(await shows('is:unseen')).toEqual(['Dockside (1, 0)', 'Harbor Street (2, 1)']);
      await client.call('setEpisodesSeen', [wager?.id ?? 0, ferry?.id ?? 0], true);
      expect(await shows('is:seen')).toEqual(['Harbor Street (2, 2)']);
      expect(await shows('is:unseen')).toEqual(['Dockside (1, 0)']);
    });

    it('gives later files to the episodes and shows they are of, and keeps what the user typed', async () => {
      writeShow('Dockside/Dockside.S01E01.mkv');
      await rescanned();
      const dockside = await showId('Dockside');
      await client.call('updateTitle', dockside, { name: 'Dockside (US)', rating: 5 });
      const [first] = (await client.call('getShow', dockside))?.episodes ?? [];
      await client.call('updateEpisode', first?.id ?? 0, { name: 'The Shift', seen: true });

      writeShow('Dockside/Dockside - 1x01 - Pilot.avi');
      writeShow('Dockside/Dockside.S01E02.mkv');
      const report = await client.call('rescan', 'series');

      expect(report.newTitles).toBe(1);
      expect(await shows()).toEqual(['Dockside (US) (2, 1)']);
      expect(await episodes('Dockside (US)')).toEqual([
        'S01E01 The Shift: Dockside.S01E01.mkv, Dockside - 1x01 - Pilot.avi',
        'S01E02 : Dockside.S01E02.mkv',
      ]);
      expect(await client.call('getShow', dockside)).toMatchObject({
        rating: 5,
        status: 'confirmed',
      });
      expect(await shows('is:new')).toEqual(['Dockside (US) (2, 1)']);
    });

    it('places, renames and moves episodes as the user says', async () => {
      writeShow('Starliner/Starliner.S01E01.First.Contact.avi');
      writeShow('Starliner/Starliner.DO.S01E02.Outer.Rim.avi');
      writeShow('Starliner/clip a.avi');
      await rescanned();
      const liner = await showId('Starliner');
      const show = await client.call('getShow', liner);
      const [, outerRim, special] = show?.episodes ?? [];
      expect(special?.name).toBe('Clip A');

      await client.call('updateEpisode', special?.id ?? 0, { season: 0, number: 1, name: '' });
      const orbit = await client.call('moveEpisodes', [outerRim?.id ?? 0], 'Starliner DO');

      expect(await shows()).toEqual(['Starliner (2, 0)', 'Starliner DO (1, 0)']);
      expect(await episodes('Starliner')).toEqual([
        'S00E01 : clip a.avi',
        'S01E01 First Contact: Starliner.S01E01.First.Contact.avi',
      ]);
      expect(await client.call('getShow', orbit)).toMatchObject({
        name: 'Starliner DO',
        status: 'confirmed',
        nameSource: 'user',
      });
      // A later copy goes to the episode where the user put it.
      writeShow('Starliner/Starliner.DO.S01E02.Outer.Rim.720p.mkv');
      await rescanned();
      expect(await shows()).toEqual(['Starliner (2, 0)', 'Starliner DO (1, 0)']);
      expect(await episodes('Starliner DO')).toEqual([
        'S01E02 Outer Rim: Starliner.DO.S01E02.Outer.Rim.avi, Starliner.DO.S01E02.Outer.Rim.720p.mkv',
      ]);
      // A show left with nothing goes.
      await client.call('moveEpisodes', [outerRim?.id ?? 0], liner);
      expect(await shows()).toEqual(['Starliner (3, 0)']);
    });

    it('makes an episode of its own of a file of an episode, and takes a show out', async () => {
      writeShow('Studio Five/Season 1/clip a.mp4');
      writeShow('Studio Five/Season 1/clip a.avi', 'another');
      await rescanned();
      const studio = await showId('Studio Five');
      const [both] = (await client.call('getShow', studio))?.episodes ?? [];
      const second = both?.files.find(({ file }) => file.name === 'clip a.avi')?.file.id ?? 0;

      const own = await client.call('moveFile', second, both?.id ?? 0, null);

      expect(await episodes('Studio Five')).toEqual([
        'S01 Clip A: clip a.mp4',
        'S01 clip a: clip a.avi',
      ]);
      expect(own).not.toBe(both?.id);

      await client.call('deleteTitle', studio);
      expect(await shows()).toEqual([]);
      const files = await client.call('getFiles', [second]);
      expect(files[0]).toMatchObject({ titleId: null, titleKind: null });
    });

    it('writes the shows and their episodes to the export', async () => {
      writeShow('Harbor Street/Harbor Street - S04E11 - The Wager.avi');
      writeShow('Harbor Street/Extras/Inside Look.avi');
      await rescanned();
      const [wager] = (await client.call('getShow', await showId('Harbor Street')))?.episodes ?? [];
      await client.call('updateEpisode', wager?.id ?? 0, { seen: true, note: 'Classic' });
      const target = path.join(dir, 'export.json');

      const summary = await library.hostHandlers.exportCatalog(target);

      expect(summary).toEqual({ path: target, titles: 0, shows: 1, files: 2 });
      const written = JSON.parse(readFileSync(target, 'utf8')) as Record<string, unknown>;
      expect(written).toMatchObject({
        films: [],
        shows: [
          {
            name: 'Harbor Street',
            status: 'proposed',
            sources: { name: 'folder' },
            files: [{ extra: true }],
            episodes: [
              {
                season: 4,
                number: 11,
                aired: null,
                name: 'The Wager',
                seen: true,
                note: 'Classic',
                files: [{ extra: false, part: null, version: '' }],
              },
            ],
          },
        ],
      });
    });

    describe('looked up on TMDb', () => {
      const posters = (): string[] =>
        existsSync(path.join(dataDir, 'posters')) ? readdirSync(path.join(dataDir, 'posters')) : [];
      /** The episodes of a show as `S01E02 Title (day)`, and `?` when TMDb did not have it. */
      const looked = async (id: number): Promise<string[]> =>
        ((await client.call('getShow', id))?.episodes ?? []).map((episode) => {
          const code = `S${String(episode.season).padStart(2, '0')}E${String(episode.number).padStart(2, '0')}`;
          const day = episode.aired === null ? '' : ` (${episode.aired})`;
          return `${code} ${episode.name}${day}${episode.lookedUp ? '' : ' ?'}`;
        });
      /** Harbor Street as a scan proposes it, an episode titled by the user, and a key for lookups. */
      const harborStreet = async (): Promise<number> => {
        writeShow('Harbor Street/Season 1/Harbor.Street.S01E01.avi');
        writeShow('Harbor Street/Season 1/Harbor Street - 1x02 - The Nightwatch.avi');
        writeShow('Harbor Street/Harbor Street - S02E03 - The Overcoat.avi');
        writeShow('Harbor Street/Harbor Street - S09E23 - The Departure.avi');
        writeShow('Harbor Street/Harbor Street - S00E01 - Notes From the Pier.avi');
        await rescanned();
        const id = await showId('Harbor Street');
        const overcoat = (await client.call('getShow', id))?.episodes.find(
          (episode) => episode.number === 3,
        );
        await client.call('updateEpisode', overcoat?.id ?? 0, { name: 'The Overcoat!' });
        await library.hostHandlers.setLookupKey(GOOD_KEY);
        tmdb.searchShows = () => [HARBOR_STREET.found];
        tmdb.shows = { 5200: HARBOR_STREET };
        return id;
      };

      it('looks nothing up for a show without a key', async () => {
        writeShow('Harbor Street/Harbor Street - S04E11 - The Wager.avi');
        await rescanned();

        await expect(client.call('findMatches', await showId('Harbor Street'))).rejects.toThrow(
          'Looking a show up needs a key for TMDb',
        );
        expect(tmdb.requests).toEqual([]);
      });

      it('sends the name and the year of the show, then reads all of its seasons by its id', async () => {
        const id = await harborStreet();
        await client.call('updateTitle', id, { note: 'Private note', rating: 5 });

        const candidates = await client.call('findMatches', id, {
          name: 'Harbor Street',
          year: 1991,
        });
        await client.call('applyMatch', id, 5200, false);

        expect(candidates).toEqual([
          expect.objectContaining({ tmdbId: 5200, title: 'Harbor Street', year: 1991 }),
        ]);
        expect(tmdb.sent()).toEqual([
          'api.themoviedb.org/3/search/tv?query=Harbor Street&first_air_date_year=1991&language=en-US&include_adult=true&page=1',
          'image.tmdb.org/t/p/w92/harbor-street.jpg',
          'api.themoviedb.org/3/tv/5200?language=en-US&append_to_response=aggregate_credits%2Cexternal_ids%2Ctranslations',
          'api.themoviedb.org/3/tv/5200?language=en-US&append_to_response=season%2F0%2Cseason%2F1%2Cseason%2F2',
          'image.tmdb.org/t/p/w342/harbor-street.jpg',
        ]);
      });

      it('gives the show what TMDb knows of it, and its episodes their titles', async () => {
        const id = await harborStreet();

        await client.call('applyMatch', id, 5200, false);

        expect(await client.call('getShow', id)).toMatchObject({
          name: 'Harbor Street',
          year: 1991,
          status: 'confirmed',
          tmdbId: 5200,
          imdbId: 'tt0105200',
          poster: `${id}.jpg`,
          credits: [
            { role: 'director', name: 'Arthur Cole', character: '' },
            { role: 'director', name: 'Samir Patel', character: '' },
            { role: 'actor', name: 'Samir Patel', character: 'Samir Patel / Himself' },
            { role: 'actor', name: 'Owen Grant', character: 'Miles Parker' },
            { role: 'actor', name: 'Ben Carter', character: 'Victor' },
          ],
        });
        expect(posters()).toEqual([`${id}.jpg`]);
        expect(await looked(id)).toEqual([
          // TMDb has no title for it: the one of its file stays.
          'S00E01 Notes From the Pier',
          'S01E01 The Harbor Pilot (1991-06-12)',
          'S01E02 The Night Watch (1991-09-18)',
          // Typed by the user.
          'S02E03 The Overcoat! (1992-02-14)',
          'S09E23 The Departure ?',
        ]);
        // Found by the title of its file, by who created it, and by who is in it.
        expect(await shows('nightwatch')).toEqual(['Harbor Street (5, 0)']);
        expect(await shows('arthur cole')).toEqual(['Harbor Street (5, 0)']);
        expect(await shows('miles')).toEqual(['Harbor Street (5, 0)']);
        expect(await shows('is:lookedup')).toEqual(['Harbor Street (5, 0)']);
        const [file] = await client.call(
          'getFiles',
          Array.from(
            (
              await client.call('search', {
                query: 'nightwatch',
                sort: { field: 'name', direction: 'asc' },
              })
            ).ids,
          ),
        );
        expect(file?.titleName).toBe('Harbor Street · S01E02 The Night Watch');
      });

      it('takes the title TMDb gives the show when asked, and finds its episodes by it', async () => {
        const id = await harborStreet();
        tmdb.shows = {
          5200: { ...HARBOR_STREET, show: { ...HARBOR_STREET.show, name: 'Harbor Street (US)' } },
        };

        await client.call('applyMatch', id, 5200, true);

        expect(await shows('pilot')).toEqual(['Harbor Street (US) (5, 0)']);
        expect((await client.call('getShow', id))?.name).toBe('Harbor Street (US)');
      });

      it('looks a show up again without keeping what the first lookup said of its episodes', async () => {
        const id = await harborStreet();
        await client.call('applyMatch', id, 5200, false);
        tmdb.shows = {
          5200: {
            ...HARBOR_STREET,
            seasons: {
              ...HARBOR_STREET.seasons,
              1: {
                season_number: 1,
                episodes: [
                  { id: 101, season_number: 1, episode_number: 1, name: 'First Light, Cold Wind' },
                ],
              },
            },
          },
        };

        await client.call('applyMatch', id, 5200, false);

        expect(await looked(id)).toEqual([
          'S00E01 Notes From the Pier',
          'S01E01 First Light, Cold Wind (1991-06-12)',
          'S01E02 The Night Watch (1991-09-18) ?',
          'S02E03 The Overcoat! (1992-02-14)',
          'S09E23 The Departure ?',
        ]);
        expect(await shows('pilot')).toEqual([]);
        expect(await shows('nightwatch')).toEqual(['Harbor Street (5, 0)']);
      });

      it('places an episode numbered through all the seasons by its title', async () => {
        writeShow('Harbor Street/Season 1/Harbor Street - 1x02 - The Nightwatch.avi');
        writeShow('Harbor Street/084 - The Overcoat.avi');
        writeShow('Harbor Street/085 - The Blank Page.avi');
        await rescanned();
        const id = await showId('Harbor Street');
        await library.hostHandlers.setLookupKey(GOOD_KEY);
        tmdb.shows = { 5200: HARBOR_STREET };

        await client.call('applyMatch', id, 5200, false);

        expect(await looked(id)).toEqual([
          'S01E02 The Night Watch (1991-09-18)',
          // Was E84: TMDb has one episode by its title.
          'S02E03 The Overcoat (1992-02-14)',
          // TMDb has no episode by its title: it stays where its file name put it.
          'SnullE85 The Blank Page ?',
        ]);
      });

      it('deletes the poster of a show that its episodes leave', async () => {
        const id = await harborStreet();
        await client.call('applyMatch', id, 5200, false);
        const all = (await client.call('getShow', id))?.episodes.map((episode) => episode.id) ?? [];

        await client.call('moveEpisodes', all, 'Harbor Street again');

        expect(await client.call('getShow', id)).toBeNull();
        await vi.waitFor(() => {
          expect(posters()).toEqual([]);
        }, WAIT);
      });

      it('writes what TMDb said of the show and its episodes to the export', async () => {
        const id = await harborStreet();
        await client.call('applyMatch', id, 5200, false);
        const target = path.join(dir, 'export.json');

        await library.hostHandlers.exportCatalog(target);

        const written = JSON.parse(readFileSync(target, 'utf8')) as Record<string, unknown>;
        expect(written).toMatchObject({
          shows: [
            {
              name: 'Harbor Street',
              tmdbId: 5200,
              imdbId: 'tt0105200',
              poster: `${id}.jpg`,
              creators: [{ name: 'Arthur Cole', source: 'tmdb' }, { name: 'Samir Patel' }],
              cast: [{ name: 'Samir Patel', character: 'Samir Patel / Himself' }, {}, {}],
              episodes: [
                { season: 0, number: 1, tmdbId: 900, otherNames: [] },
                { season: 1, number: 1, name: 'The Harbor Pilot', tmdbId: 101 },
                {
                  season: 1,
                  number: 2,
                  name: 'The Night Watch',
                  otherNames: ['The Nightwatch'],
                  sources: { name: 'tmdb' },
                  runtimeMin: 23,
                },
                { season: 2, number: 3, name: 'The Overcoat!', sources: { name: 'user' } },
                { season: 9, number: 23, tmdbId: null, lookedUpAt: null },
              ],
            },
          ],
        });
      });

      describe('many at once', () => {
        const SEARCHED = 'language=en-US&include_adult=true';
        const DESK_UK = { id: 5301, name: 'The Mailroom', first_air_date: '2003-07-09' };
        const DESK_US = { id: 5302, name: 'The Mailroom', first_air_date: '2007-03-24' };
        const PINE_RIDGE = {
          show: {
            id: 5410,
            name: 'Pine Ridge',
            original_name: 'Pine Ridge',
            first_air_date: '1992-04-08',
            seasons: [{ season_number: 1 }],
          },
          seasons: {
            1: {
              season_number: 1,
              episodes: [
                {
                  id: 1001,
                  season_number: 1,
                  episode_number: 1,
                  name: 'Pilot',
                  air_date: '1992-04-08',
                },
              ],
            },
          },
        };

        /** Four shows as a scan proposes them, and a key for lookups; their ids, in this order. */
        const catalog = async (): Promise<number[]> => {
          writeShow('Harbor Street/Harbor Street - 1x02 - The Nightwatch.avi');
          writeShow('Flatmates/Flatmates - S01E01.avi');
          writeShow('The Mailroom/The Mailroom - S01E01.avi');
          writeShow('Pine Ridge (1992)/Pine Ridge - S01E01.avi');
          await rescanned();
          await library.hostHandlers.setLookupKey(GOOD_KEY);
          tmdb.searchShows = (parameters) => {
            switch (parameters['query']) {
              case 'Harbor Street':
                // One show by exactly its name, among others.
                return [
                  { id: 9001, name: 'Harbor Street: How It Began', first_air_date: '2004-11-23' },
                  HARBOR_STREET.found,
                ];
              case 'The Mailroom':
                return [DESK_UK, DESK_US];
              case 'Pine Ridge':
                return parameters['first_air_date_year'] === '1992'
                  ? [{ ...PINE_RIDGE.show, poster_path: null }]
                  : [];
              default:
                return [];
            }
          };
          tmdb.shows = { 5200: HARBOR_STREET, 5410: PINE_RIDGE };
          return Promise.all(
            ['Harbor Street', 'Flatmates', 'The Mailroom', 'Pine Ridge'].map((name) =>
              showId(name),
            ),
          );
        };
        const missOf = async (name: string): Promise<string | null | undefined> =>
          (await client.call('getShow', await showId(name)))?.lookupMiss;

        it('gives each show the one show TMDb has by its name, its episodes their titles, and lists the others to review', async () => {
          const ids = await catalog();
          expect(await client.call('planLookups', ids, 'show')).toEqual({
            titles: 4,
            withoutYear: 0,
          });
          // Shows are not films.
          expect(await client.call('planLookups', ids, 'film')).toEqual({
            titles: 0,
            withoutYear: 0,
          });
          expect(tmdb.requests).toEqual([]);
          statuses.length = 0;

          const report = await client.call('lookUpMany', ids, 'show');

          expect(tmdb.sent()).toEqual([
            `api.themoviedb.org/3/search/tv?query=Harbor Street&${SEARCHED}&page=1`,
            'api.themoviedb.org/3/tv/5200?language=en-US&append_to_response=aggregate_credits%2Cexternal_ids%2Ctranslations',
            'api.themoviedb.org/3/tv/5200?language=en-US&append_to_response=season%2F0%2Cseason%2F1%2Cseason%2F2',
            'image.tmdb.org/t/p/w342/harbor-street.jpg',
            `api.themoviedb.org/3/search/tv?query=Flatmates&${SEARCHED}&page=1`,
            `api.themoviedb.org/3/search/tv?query=The Mailroom&${SEARCHED}&page=1`,
            `api.themoviedb.org/3/search/tv?query=Pine Ridge&first_air_date_year=1992&${SEARCHED}&page=1`,
            'api.themoviedb.org/3/tv/5410?language=en-US&append_to_response=aggregate_credits%2Cexternal_ids%2Ctranslations',
            'api.themoviedb.org/3/tv/5410?language=en-US&append_to_response=season%2F1',
          ]);
          expect(report).toMatchObject({
            subject: 'show',
            outcome: 'done',
            done: 4,
            total: 4,
            matched: 2,
            missed: 2,
            failed: 0,
            error: null,
          });
          expect(waits).toEqual([150, 150, 150]);

          // Found: given what TMDb knows of it, its episodes titled, and still proposed.
          const found = ids[0] ?? 0;
          expect(await client.call('getShow', found)).toMatchObject({
            status: 'proposed',
            tmdbId: 5200,
            year: 1991,
            lookupMiss: null,
          });
          expect(await looked(found)).toEqual(['S01E02 The Night Watch (1991-09-18)']);
          expect(await looked(ids[3] ?? 0)).toEqual(['S01E01 Pilot (1992-04-08)']);
          expect(await shows('is:lookedup is:proposed')).toEqual([
            'Harbor Street (1, 0)',
            'Pine Ridge (1, 0)',
          ]);
          expect(await shows('is:unmatched')).toEqual(['Flatmates (1, 0)', 'The Mailroom (1, 0)']);
          expect(await missOf('Flatmates')).toBe('not-found');
          expect(await missOf('The Mailroom')).toBe('several');

          expect(statuses[0]?.lookups).toEqual({
            subject: 'show',
            done: 0,
            total: 4,
            matched: 0,
            missed: 0,
          });
          expect(statuses.at(-1)).toMatchObject({ lookups: null, lastLookups: report });

          // Those looked up are not again.
          expect(await client.call('planLookups', ids, 'show')).toEqual({
            titles: 2,
            withoutYear: 0,
          });
        });

        it('reads up to three pages of shows by the name of a show without a year', async () => {
          const ids = await catalog();
          tmdb.showPages = 5;
          tmdb.searchShows = (parameters) =>
            ({
              '1': [{ id: 1, name: 'Flatmates', first_air_date: '2000-04-12' }],
              '3': [{ id: 2, name: 'Flatmates', first_air_date: '2020-01-01' }],
            })[parameters['page'] ?? ''] ?? [];

          await client.call('lookUpMany', [ids[1] ?? 0], 'show');

          expect(tmdb.sent()).toEqual(
            [1, 2, 3].map(
              (page) => `api.themoviedb.org/3/search/tv?query=Flatmates&${SEARCHED}&page=${page}`,
            ),
          );
          expect(await missOf('Flatmates')).toBe('several');
        });

        it('looks up films or shows, one lot at a time', async () => {
          const ids = await catalog();
          let refused: unknown = null;
          whileWaiting = async () => {
            refused = await client.call('lookUpMany', [], 'film').catch((error: unknown) => error);
            await client.call('cancelLookups');
          };

          const report = await client.call('lookUpMany', ids, 'show');

          expect(String(refused)).toContain('Shows are being looked up already.');
          expect(report).toMatchObject({ subject: 'show', outcome: 'canceled', done: 1 });
        });
      });
    });
  });

  describe('closing while work is under way', () => {
    it('stops a scan that is probing files and waits for it before closing the database', async () => {
      write('Cold Harbor (1996).mkv');
      const root = await client.call('addRoot', films, 'films');
      const started = Promise.withResolvers<AbortSignal>();
      const release = Promise.withResolvers<MediaInfo>();
      disk.probe = (_filePath, signal) => {
        started.resolve(signal);
        return release.promise;
      };

      const scanning = client.call('scanRoot', root.id);
      const signal = await started.promise;

      let closed = false;
      const closing = library.close().then(() => {
        closed = true;
      });
      await Promise.resolve();
      expect(signal.aborted).toBe(true);
      expect(closed).toBe(false);

      release.reject(new DOMException('Aborted', 'AbortError'));
      await closing;
      expect(closed).toBe(true);
      await expect(scanning).resolves.toMatchObject({ outcome: 'done' });

      open();
      expect(await find('')).toEqual(['Cold Harbor (1996).mkv']);
    });

    it('stops a launch check and waits for it before closing the database', async () => {
      write('Cold Harbor (1996).mkv');
      const root = await client.call('addRoot', films, 'films');
      await client.call('scanRoot', root.id);
      const started = Promise.withResolvers<AbortSignal>();
      const release = Promise.withResolvers<never>();
      disk.listVideoFiles = (_root, signal) => {
        started.resolve(signal);
        return release.promise;
      };

      const checking = library.checkAtLaunch();
      const signal = await started.promise;

      let closed = false;
      const closing = library.close().then(() => {
        closed = true;
      });
      await Promise.resolve();
      expect(signal.aborted).toBe(true);
      expect(closed).toBe(false);

      release.reject(new DOMException('Aborted', 'AbortError'));
      await Promise.all([closing, checking]);
      expect(closed).toBe(true);
    });

    it('aborts TMDb lookups and waits for them before closing the database', async () => {
      write('Morning Fog (1988).mkv');
      const root = await client.call('addRoot', films, 'films');
      await client.call('scanRoot', root.id);
      const { ids } = await client.call('searchTitles', {
        query: '',
        sort: { field: 'name', direction: 'asc' },
      });
      await library.hostHandlers.setLookupKey(GOOD_KEY);
      const started = Promise.withResolvers<AbortSignal | undefined>();
      const release = Promise.withResolvers<Response>();
      fetchImpl = (_url, init) => {
        started.resolve(init?.signal ?? undefined);
        return release.promise;
      };

      const looking = client.call('lookUpMany', Array.from(ids), 'film');
      const signal = await started.promise;

      let closed = false;
      const closing = library.close().then(() => {
        closed = true;
      });
      await Promise.resolve();
      expect(signal?.aborted).toBe(true);
      expect(closed).toBe(false);

      release.reject(new DOMException('Aborted', 'AbortError'));
      await closing;
      expect(closed).toBe(true);
      await expect(looking).resolves.toMatchObject({ outcome: 'failed' });
    });

    it('aborts a frame grab, writes nothing, and waits through host shutdown', async () => {
      write('Cold Harbor (1996).mkv');
      const root = await client.call('addRoot', films, 'films');
      await client.call('scanRoot', root.id);
      const { ids } = await client.call('search', {
        query: '',
        sort: { field: 'name', direction: 'asc' },
      });
      const started = Promise.withResolvers<AbortSignal | undefined>();
      const release = Promise.withResolvers<Uint8Array>();
      disk.frame = (_filePath, _durationMs, signal) => {
        started.resolve(signal);
        return release.promise;
      };

      const taking = client.call('takeFrame', ids[0] ?? 0);
      const signal = await started.promise;

      let shutDown = false;
      const stopping = Promise.resolve(library.hostHandlers.shutdown()).then(() => {
        shutDown = true;
      });
      const again = library.close();
      await Promise.resolve();
      expect(signal?.aborted).toBe(true);
      expect(shutDown).toBe(false);

      const takingRejection = expect(taking).rejects.toThrow();
      release.resolve(Uint8Array.of(0xff, 0xd8, 0xff, 0xd9));
      await Promise.all([stopping, again]);
      expect(shutDown).toBe(true);
      await takingRejection;
      expect(existsSync(path.join(dataDir, 'frames'))).toBe(false);
    });
  });

  it('reports the SQLite version in hostHandlers.smokeCheck', async () => {
    const report = await library.hostHandlers.smokeCheck();
    expect(report.sqliteVersion).toMatch(/^\d+\.\d+/);
  });
});
