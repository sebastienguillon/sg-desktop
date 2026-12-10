import type { Channel, RpcHandlers } from '@sg/electron-kit/shared';
import { createLogger, RpcServer } from '@sg/electron-kit/shared';
import type {
  Credit,
  Episode,
  EpisodePatch,
  ExportSummary,
  FileSummary,
  FolderChanges,
  FolderKind,
  LibraryRoot,
  LibraryStatus,
  LookupProgress,
  LookupReport,
  LookupSubject,
  RescanProgress,
  RescanReport,
  ScanCounts,
  ScanProgress,
  ScanReport,
  Settings,
  ShowDetail,
  TitleDetail,
  TitleFile,
  TitleFilePatch,
  TitlePatch,
} from '@shared/model';
import { FOLDER_KINDS, NO_COUNTS } from '@shared/model';
import { DATABASE_FILE, FRAMES_DIR, POSTERS_DIR } from '@shared/product';
import type {
  LibraryApi,
  LibraryEvents,
  ScanOptions,
  WorkerHostApi,
  WorkerSmokeReport,
} from '@shared/worker-api';
import { existsSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { backupDaily } from './database/backup';
import type { Db } from './database/database';
import { openDatabase } from './database/database';
import { Frames } from './frames/frames';
import { FilesRepository } from './library/files-repository';
import { normalizeRoot, rootsOverlap, splitRelative, toAbsolute } from './library/paths';
import type { RootRecord } from './library/roots-repository';
import { RootsRepository } from './library/roots-repository';
import { SettingsRepository } from './library/settings-repository';
import { LookupService } from './lookup/lookup-service';
import { lookUpMany, planLookups } from './lookup/many-lookups';
import type { Fetch } from './lookup/tmdb';
import { LookupError, Tmdb } from './lookup/tmdb';
import { parseName } from './naming/parse-name';
import { PeopleRepository } from './people/people-repository';
import { NO_MEDIA_INFO, ProbeTransientError, ProbeUnavailableError } from './probe/probe';
import type { Disk, SurveyCounts } from './scan/scanner';
import { diskFor, RootUnreachableError, scan, survey } from './scan/scanner';
import { SearchService } from './search/search-service';
import { SeriesProposer } from './series/series-proposer';
import { ShowsRepository } from './series/shows-repository';
import { searchWords } from './search/title-query';
import { countNew, TitleSearch } from './search/title-search';
import { exportCatalog } from './titles/export';
import { Proposer } from './titles/proposer';
import { TitlesRepository } from './titles/titles-repository';

const log = createLogger('library');

/** While a scan reads files, windows hear of its progress this often at most. */
const STATUS_INTERVAL_MS = 150;
/** …and list the files it has added so far this often. */
const REFRESH_INTERVAL_MS = 2_000;
/** How many files have their running time read at once. */
const PROBES_AT_ONCE = 3;

export interface WorkerConfig {
  readonly dataDir: string;
  readonly resourcesDir?: string | null;
  readonly appVersion: string;
  /** The disk as scans read it; tests give their own. */
  readonly disk?: Disk;
  /** What lookups reach TMDb with; the `fetch` of Node unless given. */
  readonly fetch?: Fetch;
  /** How lookups of many films wait between two of them; tests wait less. */
  readonly wait?: (ms: number, signal: AbortSignal) => Promise<void>;
}

/** Resolves after `ms`, or as soon as `signal` aborts. */
function wait(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) {
      resolve();
      return;
    }
    const done = (): void => {
      clearTimeout(timer);
      signal.removeEventListener('abort', done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal.addEventListener('abort', done, { once: true });
  });
}

interface RunningLookups {
  readonly controller: AbortController;
  progress: LookupProgress;
}

interface RunningScan {
  /** The folder being scanned; the next one, as a rescan goes on. */
  rootId: number;
  /** Stops the scan, and the rescan it is part of. */
  readonly controller: AbortController;
  progress: ScanProgress;
  rescan: RescanProgress | null;
}

type ByKind<T> = Record<FolderKind, T>;

/**
 * The catalog: its database, the folders the user listed, their files and the films these are.
 * Serves the renderer (`LibraryApi`) and the main process (`WorkerHostApi`). It reads a folder
 * when asked to scan it, and lists the film folders at launch when the user wants it (opening no
 * file): there is no watcher.
 */
export class Library {
  private readonly db: Db;
  private readonly backupDir: string;
  private readonly appVersion: string;
  private readonly disk: Disk;
  private readonly roots: RootsRepository;
  private readonly files: FilesRepository;
  private readonly titles: TitlesRepository;
  private readonly shows: ShowsRepository;
  private readonly people: PeopleRepository;
  private readonly settings: SettingsRepository;
  private readonly searchService: SearchService;
  private readonly titleSearch: TitleSearch;
  private readonly proposer: Proposer;
  private readonly seriesProposer: SeriesProposer;
  private readonly lookup: LookupService;
  private readonly frames: Frames;
  private readonly renderers = new Set<RpcServer<LibraryApi, LibraryEvents>>();
  /** Aborted by `close()`: cuts short in-flight work and refuses new async work. */
  private readonly closing = new AbortController();
  /** In-flight scans, checks, lookups and frame grabs that `close()` waits for. */
  private readonly inflight = new Set<Promise<unknown>>();
  /** Shared shutdown promise so repeated `close()` calls await the same teardown. */
  private closed: Promise<void> | null = null;
  private running: RunningScan | null = null;
  /** The check of folders under way, which a scan stops. */
  private checking: AbortController | null = null;
  private readonly changes: ByKind<FolderChanges | null> = { films: null, series: null };
  private readonly lastRescan: ByKind<RescanReport | null> = { films: null, series: null };
  private readonly wait: (ms: number, signal: AbortSignal) => Promise<void>;
  private lookingUp: RunningLookups | null = null;
  private lastLookups: LookupReport | null = null;
  private probeUnavailable = false;
  private statusSentAt = 0;
  private refreshSentAt = 0;
  private startupTimer: NodeJS.Timeout | undefined;

  readonly hostHandlers: RpcHandlers<WorkerHostApi> = {
    resolvePath: (id) => this.resolvePath(id),
    exportCatalog: (file): ExportSummary =>
      exportCatalog(this.db, file, this.appVersion, Date.now()),
    checkLookupKey: (key) => this.runAsync(() => this.lookup.checkKey(key)),
    setLookupKey: (key) => {
      this.lookup.setKey(key);
      this.emit('status', this.status());
    },
    smokeCheck: (): WorkerSmokeReport => {
      const row = this.db.prepare('SELECT sqlite_version() AS version').get() as
        { readonly version: string } | undefined;
      if (row === undefined || row.version === '') {
        throw new Error('Cannot read SQLite version.');
      }
      return { sqliteVersion: row.version };
    },
    shutdown: () => this.close(),
  };

  private readonly handlers: RpcHandlers<LibraryApi> = {
    search: (request) => this.searchService.search(request),
    getFiles: (ids): readonly FileSummary[] => this.files.summaries(ids),
    takeFrame: (id) => this.takeFrame(id),
    searchTitles: (request) => this.titleSearch.search(request),
    getTitles: (ids, query) => this.titles.summaries(ids, searchWords(query)),
    getTitle: (id) => this.title(id),
    updateTitle: (id, patch) => {
      this.updateTitle(id, patch);
    },
    setCredits: (id, credits) => {
      this.setCredits(id, credits);
    },
    updateTitleFile: (titleId, fileId, patch) => {
      this.updateTitleFile(titleId, fileId, patch);
    },
    moveFile: (fileId, fromId, toId) => this.moveFile(fileId, fromId, toId),
    mergeTitles: (fromId, intoId) => {
      const from = this.titles.get(fromId);
      this.titles.merge(fromId, intoId, Date.now());
      if (from !== undefined) {
        this.lookup.handOver(from, intoId);
      }
      this.titlesChanged(null);
    },
    deleteTitle: (id) => {
      const poster = this.titles.get(id)?.poster ?? null;
      this.titles.delete(id);
      this.lookup.forget(poster);
      this.titlesChanged(null);
    },
    searchShows: (request) => this.titleSearch.searchShows(request),
    getShows: (ids, query) => this.shows.summaries(ids, searchWords(query)),
    getShow: (id) => this.show(id),
    updateEpisode: (id, patch) => {
      this.updateEpisode(id, patch);
    },
    setEpisodesSeen: (ids, seen) => {
      this.shows.setSeen(ids, seen, Date.now());
      this.titlesChanged(null);
    },
    moveEpisodes: (ids, to) => this.moveEpisodes(ids, to),
    suggestPeople: (text) => this.titles.suggestPeople(text),
    searchPeople: (query) => this.people.search(query),
    getPeople: (ids) => this.people.summaries(ids),
    getPerson: (id) => this.people.detail(id),
    updatePerson: (id, patch) => {
      this.titlesChanged(this.people.update(id, patch));
    },
    mergePeople: (fromId, intoId) => {
      this.titlesChanged(this.people.merge(fromId, intoId));
    },
    findMatches: (id, query) => this.runAsync(() => this.lookup.findMatches(id, query)),
    applyMatch: (id, tmdbId, rename) =>
      this.runAsync(async () => {
        await this.lookup.applyMatch(id, tmdbId, rename);
        if (!this.closing.signal.aborted && this.db.open) {
          this.titlesChanged([id]);
        }
      }),
    planLookups: (ids, subject) => planLookups(this.titles, ids, subject),
    lookUpMany: (ids, subject) => this.lookUpMany(ids, subject),
    cancelLookups: () => {
      this.lookingUp?.controller.abort();
    },
    listRoots: () => this.listRoots(),
    addRoot: (folder, kind) => this.addRoot(folder, kind),
    removeRoot: (id) => {
      this.removeRoot(id);
    },
    scanRoot: (id, options) => this.scanRoot(id, options),
    rescan: (kind) => this.rescan(kind),
    cancelScan: () => {
      this.running?.controller.abort();
    },
    getStatus: () => this.status(),
    getSettings: (): Settings => this.settings.get(),
    updateSettings: (patch): Settings => this.settings.update(patch),
  };

  constructor(config: WorkerConfig) {
    mkdirSync(config.dataDir, { recursive: true });
    this.backupDir = path.join(config.dataDir, 'backups');
    this.appVersion = config.appVersion;
    this.db = openDatabase(path.join(config.dataDir, DATABASE_FILE), {
      backupDir: this.backupDir,
    });
    this.disk = config.disk ?? diskFor(config.resourcesDir ?? null);
    this.wait = config.wait ?? wait;
    this.frames = new Frames(path.join(config.dataDir, FRAMES_DIR));
    this.roots = new RootsRepository(this.db);
    this.files = new FilesRepository(this.db, (signature) => this.frames.of(signature));
    this.titles = new TitlesRepository(this.db);
    this.shows = new ShowsRepository(this.db, this.titles);
    this.people = new PeopleRepository(this.db, this.titles);
    this.settings = new SettingsRepository(this.db);
    this.searchService = new SearchService(this.db);
    this.titleSearch = new TitleSearch(this.db);
    this.proposer = new Proposer(this.db, this.titles);
    this.seriesProposer = new SeriesProposer(this.db, this.titles, this.shows);
    this.lookup = new LookupService({
      titles: this.titles,
      shows: this.shows,
      tmdb: new Tmdb(config.fetch ?? fetch, this.closing.signal),
      postersDir: path.join(config.dataDir, POSTERS_DIR),
      language: () => this.settings.get().lookupLanguage,
      now: Date.now,
    });
  }

  /**
   * Schedules post-startup housekeeping off the boot path so initial RPCs are served first:
   * cleans orphaned frames, makes today's copy of the catalog once there is something in it, and
   * proposes titles for any unproposed files.
   */
  start(): void {
    if (this.closing.signal.aborted || this.startupTimer !== undefined) {
      return;
    }
    this.startupTimer = setTimeout(() => {
      this.startupTimer = undefined;
      if (this.closing.signal.aborted || !this.db.open) {
        return;
      }
      try {
        // Frames of contents that no file has any more: their files left the catalog.
        this.frames.keepOnly(this.files.signatures());
      } catch (error) {
        log.warn('Cannot put away the frames of files gone:', error);
      }
      if (this.roots.list().length === 0) {
        return;
      }
      try {
        const copy = backupDaily(this.db, this.backupDir, 'catalog', Date.now());
        if (copy !== null) {
          log.info(`Catalog copied to ${copy}`);
        }
      } catch (error) {
        log.error('Cannot copy the catalog:', error);
      }
      this.propose();
    }, 0);
  }

  /**
   * Lists the film folders, when the user wants it (`Settings.checkAtLaunch`), to tell what changed
   * since their last scan; windows hear of it with the status. No file is opened and nothing is
   * written, and a scan started meanwhile stops it. The folders of series are not listed.
   */
  async checkAtLaunch(): Promise<void> {
    if (this.closing.signal.aborted) {
      return;
    }
    if (this.settings.get().checkAtLaunch) {
      await this.track(this.checkFolders('films'));
    }
  }

  /** Serves a window over `channel`; returns the function that stops. */
  attachRenderer(channel: Channel): () => void {
    if (this.closing.signal.aborted) {
      return () => undefined;
    }
    const server = new RpcServer<LibraryApi, LibraryEvents>(channel, this.handlers);
    this.renderers.add(server);
    return () => {
      this.renderers.delete(server);
      server.dispose();
    };
  }

  /**
   * Stops running scans, probes, lookups, launch checks and frame grabs, waits for them to end
   * while the database is still open, and then closes it. Calling `close()` more than once awaits
   * the same shutdown.
   */
  close(): Promise<void> {
    this.closed ??= this.shutDown();
    return this.closed;
  }

  private async shutDown(): Promise<void> {
    this.closing.abort();
    clearTimeout(this.startupTimer);
    this.startupTimer = undefined;
    this.running?.controller.abort();
    this.checking?.abort();
    this.lookingUp?.controller.abort();
    for (const renderer of this.renderers) {
      renderer.dispose();
    }
    this.renderers.clear();
    await this.frames.stop();
    while (this.inflight.size > 0) {
      await Promise.all([...this.inflight]);
    }
    if (this.db.open) {
      this.db.pragma('optimize');
      this.db.close();
    }
  }

  private track<T>(work: Promise<T>): Promise<T> {
    // Wrap settlement into a promise that never rejects so tracking never triggers unhandled
    // rejections when a caller intentionally receives a rejected RPC call.
    const done = work.then(
      () => undefined,
      () => undefined,
    );
    this.inflight.add(done);
    void done.finally(() => {
      this.inflight.delete(done);
    });
    return work;
  }

  private runAsync<T>(work: () => Promise<T>): Promise<T> {
    if (this.closing.signal.aborted) {
      return Promise.reject(new Error('The catalog is closing.'));
    }
    return this.track(work());
  }

  private emit<K extends keyof LibraryEvents>(name: K, payload: LibraryEvents[K]): void {
    for (const renderer of this.renderers) {
      renderer.emit(name, payload);
    }
  }

  /** Films changed, and with them what the files say of their film. */
  private titlesChanged(ids: readonly number[] | null): void {
    this.emit('titlesChanged', { ids });
    this.emit('filesChanged', { ids: null });
    this.emit('status', this.status());
  }

  private status(): LibraryStatus {
    return {
      scan: this.running?.progress ?? null,
      rescan: this.running?.rescan ?? null,
      changes: { ...this.changes },
      lastRescan: { ...this.lastRescan },
      ...this.files.counts(),
      titleCount: this.titles.count(),
      showCount: this.shows.count(),
      probeUnavailable: this.probeUnavailable,
      lookupReady: this.lookup.ready,
      lookups: this.lookingUp?.progress ?? null,
      lastLookups: this.lastLookups,
    };
  }

  /**
   * Looks up films, or shows, `ids` one after the other (`lookUpMany` says how). Windows hear how
   * far it is with the status, and see the titles it changed every little while.
   */
  private lookUpMany(ids: readonly number[], subject: LookupSubject): Promise<LookupReport> {
    return this.runAsync(async () => {
      if (this.lookingUp !== null) {
        throw new Error(
          `${this.lookingUp.progress.subject === 'film' ? 'Films' : 'Shows'} are being looked up already.`,
        );
      }
      if (!this.lookup.ready) {
        throw new LookupError('no-key', '', subject);
      }
      const running: RunningLookups = {
        controller: new AbortController(),
        progress: { subject, done: 0, total: 0, matched: 0, missed: 0 },
      };
      this.lookingUp = running;
      let changed: number[] = [];
      let shownAt = Date.now();
      const show = (): void => {
        if (changed.length > 0 && !this.closing.signal.aborted && this.db.open) {
          this.titlesChanged(changed);
        }
        changed = [];
        shownAt = Date.now();
      };
      try {
        const report = await lookUpMany(
          {
            lookup: this.lookup,
            titles: this.titles,
            now: Date.now,
            wait: this.wait,
            onProgress: (progress) => {
              running.progress = progress;
              if (!this.closing.signal.aborted && this.db.open) {
                this.emit('status', this.status());
              }
            },
            onChanged: (id) => {
              changed.push(id);
              if (Date.now() - shownAt >= REFRESH_INTERVAL_MS) {
                show();
              }
            },
          },
          ids,
          subject,
          running.controller.signal,
        );
        this.lastLookups = report;
        return report;
      } finally {
        this.lookingUp = null;
        show();
        if (!this.closing.signal.aborted && this.db.open) {
          this.emit('status', this.status());
        }
      }
    });
  }

  private title(id: number): TitleDetail | null {
    const title = this.titles.get(id);
    if (title === undefined) {
      return null;
    }
    const links = this.titles.links(id);
    const files = new Map(
      this.files.summaries(links.map((link) => link.fileId)).map((file) => [file.id, file]),
    );
    return {
      id,
      name: title.name,
      nameSource: title.nameSource,
      ...this.titles.names(id),
      year: title.year,
      yearSource: title.yearSource,
      status: title.status,
      seen: title.seen,
      rating: title.rating,
      note: title.note,
      credits: this.titles.credits(id),
      files: links.flatMap(({ fileId, extra, part, version }) => {
        const file = files.get(fileId);
        return file === undefined ? [] : [{ file, extra, part, version }];
      }),
      tmdbId: title.tmdbId,
      imdbId: title.imdbId,
      runtimeMin: title.runtimeMin,
      poster: title.poster,
      lookedUpAt: title.lookedUpAt,
      lookupMiss: title.lookedUpAt === null ? title.lookupMiss : null,
    };
  }

  private show(id: number): ShowDetail | null {
    const show = this.titles.get(id);
    if (show?.kind !== 'show') {
      return null;
    }
    const episodes = this.shows.episodes(id);
    const links = this.titles.linksFor([id, ...episodes.map((episode) => episode.titleId)]);
    const files = new Map(
      this.files
        .summaries(Array.from(links.values(), (each) => each.map((link) => link.fileId)).flat())
        .map((file) => [file.id, file]),
    );
    const filesOf = (titleId: number): TitleFile[] =>
      (links.get(titleId) ?? []).flatMap(({ fileId, extra, part, version }) => {
        const file = files.get(fileId);
        return file === undefined ? [] : [{ file, extra, part, version }];
      });
    return {
      id,
      name: show.name,
      nameSource: show.nameSource,
      year: show.year,
      yearSource: show.yearSource,
      status: show.status,
      rating: show.rating,
      note: show.note,
      credits: this.titles.credits(id),
      episodes: episodes.map((episode): Episode => {
        const mine = filesOf(episode.titleId);
        const copies = mine.filter((each) => !each.extra);
        const durations = copies.flatMap(({ file }) =>
          file.durationMs === null ? [] : [file.durationMs],
        );
        let availability: Episode['availability'] = 'none';
        if (copies.length > 0) {
          availability = copies.some(({ file }) => file.state !== 'missing')
            ? 'present'
            : 'missing';
        }
        return {
          id: episode.titleId,
          season: episode.season,
          number: episode.number,
          aired: episode.aired,
          name: episode.name,
          nameSource: episode.nameSource,
          status: episode.status,
          seen: episode.seen,
          rating: episode.rating,
          note: episode.note,
          durationMs: durations.length === 0 ? null : Math.max(...durations),
          availability,
          files: mine,
          lookedUp: episode.lookedUpAt !== null,
        };
      }),
      extras: filesOf(id),
      tmdbId: show.tmdbId,
      imdbId: show.imdbId,
      poster: show.poster,
      lookedUpAt: show.lookedUpAt,
      lookupMiss: show.lookedUpAt === null ? show.lookupMiss : null,
    };
  }

  private updateEpisode(id: number, patch: EpisodePatch): void {
    this.shows.updateEpisode(id, patch, Date.now());
    this.titlesChanged(null);
  }

  /** Gives episodes to a show, or to a new one called `to`; resolves with the show they went to. */
  private moveEpisodes(ids: readonly number[], to: number | string): number {
    const now = Date.now();
    let gone: string[] = [];
    const showId = this.db.transaction((): number => {
      let target: number;
      if (typeof to === 'string') {
        const name = to.trim();
        if (name === '') {
          throw new Error('A new show needs a name.');
        }
        target = this.shows.createShow(name, 'user', null, now);
        this.titles.update(target, { status: 'confirmed' }, now);
      } else if (this.titles.get(to)?.kind === 'show') {
        target = to;
      } else {
        throw new Error('This show is no longer in the catalog.');
      }
      gone = this.shows.moveEpisodes(ids, target);
      return target;
    })();
    for (const poster of gone) {
      this.lookup.forget(poster);
    }
    this.titlesChanged(null);
    return showId;
  }

  private updateTitle(id: number, patch: TitlePatch): void {
    this.titles.update(id, patch, Date.now());
    this.titlesChanged([id]);
  }

  private setCredits(id: number, credits: readonly Credit[]): void {
    const now = Date.now();
    this.db.transaction(() => {
      this.titles.setCredits(id, credits, 'user', now);
      this.titles.update(id, { status: 'confirmed' }, now);
    })();
    this.titlesChanged([id]);
  }

  private updateTitleFile(titleId: number, fileId: number, patch: TitleFilePatch): void {
    this.titles.updateLink(titleId, fileId, patch);
    this.titlesChanged([titleId]);
  }

  private moveFile(fileId: number, fromId: number | null, toId: number | null): number {
    const file = this.files.get(fileId);
    if (file === undefined) {
      throw new Error('This file is no longer in the catalog.');
    }
    if (toId !== null && this.titles.get(toId) === undefined) {
      throw new Error('This film is no longer in the catalog.');
    }
    const now = Date.now();
    const target = this.db.transaction((): number => {
      const before =
        fromId === null
          ? undefined
          : this.titles.links(fromId).find((link) => link.fileId === fileId);
      if (fromId !== null) {
        this.titles.removeLink(fromId, fileId);
      }
      if (toId !== null) {
        this.titles.setLink({
          titleId: toId,
          fileId,
          extra: before?.extra ?? false,
          part: before?.part ?? null,
          version: before?.version ?? '',
        });
        return toId;
      }
      const { name, ext } = splitRelative(file.relPath);
      const base = ext === '' ? name : name.slice(0, -(ext.length + 1));
      // An episode of its own in the same show, without a place: the user gives it one.
      const place = fromId === null ? undefined : this.shows.place(fromId);
      if (place !== undefined) {
        const episode = this.shows.createEpisode(
          place.showId,
          { season: place.season, number: null, aired: null, name: base, nameSource: 'file' },
          now,
        );
        this.titles.setLink({
          titleId: episode,
          fileId,
          extra: false,
          part: null,
          version: before?.version ?? '',
        });
        return episode;
      }
      // A film of its own, named as a scan would have named it.
      const parsed = parseName(base, { maxYear: new Date(now).getFullYear() + 1 });
      const created = this.titles.create(
        { name: parsed.title === '' ? base : parsed.title, nameSource: 'file', year: parsed.year },
        now,
      );
      this.titles.setLink({
        titleId: created,
        fileId,
        extra: false,
        part: null,
        version: parsed.version,
      });
      return created;
    })();
    this.titlesChanged(null);
    return target;
  }

  /**
   * Proposes films, and shows and their episodes, for the files that have had none proposed; reads
   * the catalog alone.
   */
  private propose(): void {
    let changed = 0;
    try {
      const films = this.proposer.run(Date.now());
      if (films.length > 0) {
        log.info(`Films proposed or given files: ${films.length}`);
      }
      changed += films.length;
    } catch (error) {
      log.error('Cannot propose films:', error);
    }
    try {
      const shows = this.seriesProposer.run(Date.now());
      if (shows.length > 0) {
        log.info(`Shows proposed or given files: ${shows.length}`);
      }
      changed += shows.length;
    } catch (error) {
      log.error('Cannot propose shows:', error);
    }
    if (changed > 0) {
      this.titlesChanged(null);
    }
  }

  private listRoots(): Promise<LibraryRoot[]> {
    return this.runAsync(() => Promise.all(this.roots.list().map((root) => this.describe(root))));
  }

  private async describe(root: RootRecord): Promise<LibraryRoot> {
    return {
      id: root.id,
      path: root.path,
      kind: root.kind,
      online: await this.disk.isDirectory(root.path),
      ...this.roots.stats(root.id),
      lastScan: this.roots.lastScan(root.id),
    };
  }

  private addRoot(folder: string, kind: FolderKind): Promise<LibraryRoot> {
    return this.runAsync(async () => {
      if (!FOLDER_KINDS.includes(kind)) {
        throw new Error(`Not a kind of folder: ${kind}`);
      }
      const normalized = normalizeRoot(folder);
      if (!(await this.disk.isDirectory(normalized))) {
        throw new Error(`Not a folder that can be read: ${normalized}`);
      }
      if (this.closing.signal.aborted) {
        throw new Error('The catalog is closing.');
      }
      const overlapping = this.roots.list().find((root) => rootsOverlap(root.path, normalized));
      if (overlapping !== undefined) {
        throw new Error(
          overlapping.path === normalized
            ? `This folder is already listed: ${normalized}`
            : `This folder and a listed one hold each other: ${overlapping.path}`,
        );
      }
      const root = this.roots.insert(normalized, kind, Date.now());
      this.emit('rootsChanged', null);
      return this.describe(root);
    });
  }

  /** The films of the folder stay: they are what the user entered, with or without files. */
  private removeRoot(id: number): void {
    if (this.running?.rootId === id) {
      throw new Error('This folder is being scanned. Stop the scan first.');
    }
    this.roots.delete(id);
    this.emit('rootsChanged', null);
    this.titlesChanged(null);
  }

  private scanRoot(id: number, options?: ScanOptions): Promise<ScanReport> {
    return this.runAsync(async () => {
      if (this.running !== null) {
        throw new Error('A scan is already running.');
      }
      const root = this.roots.get(id);
      if (root === undefined) {
        throw new Error('This folder is no longer listed.');
      }
      const running = this.startRunning(id, null);
      try {
        const report = await this.scanOne(root, running, options?.force === true);
        if (report.outcome !== 'held' && report.counts.added > 0 && !this.closing.signal.aborted) {
          this.markNew(root.kind, report.startedAt);
        }
        // What the check at launch found of these folders may be out of date.
        this.changes[root.kind] = null;
        return report;
      } finally {
        this.finishRunning();
      }
    });
  }

  /**
   * Scans the folders of `kind` one after the other, with one Stop for all. A folder that cannot be
   * reached is passed over, as is one whose scan is held: the user sees why on the Folders page.
   */
  private rescan(kind: FolderKind): Promise<RescanReport> {
    return this.runAsync(async () => {
      if (this.running !== null) {
        throw new Error('A scan is already running.');
      }
      const folders = this.roots.ofKind(kind);
      const startedAt = Date.now();
      const counts: { -readonly [K in keyof ScanCounts]: ScanCounts[K] } = { ...NO_COUNTS };
      const held: string[] = [];
      const unreachable: string[] = [];
      let outcome: RescanReport['outcome'] = 'done';
      const [first] = folders;
      if (first !== undefined) {
        const running = this.startRunning(first.id, { kind, folder: 1, folders: folders.length });
        const { signal } = running.controller;
        try {
          for (const [index, root] of folders.entries()) {
            if (signal.aborted) {
              break;
            }
            running.rootId = root.id;
            running.rescan = { kind, folder: index + 1, folders: folders.length };
            let report: ScanReport;
            try {
              report = await this.scanOne(root, running, false);
            } catch (error) {
              if (error instanceof RootUnreachableError) {
                unreachable.push(root.path);
                continue;
              }
              throw error;
            }
            if (report.outcome === 'held') {
              held.push(root.path);
            } else {
              for (const key of Object.keys(counts) as (keyof ScanCounts)[]) {
                counts[key] += report.counts[key];
              }
            }
          }
        } finally {
          if (signal.aborted) {
            outcome = 'canceled';
          }
          this.finishRunning();
        }
      }
      if (counts.added > 0 && !this.closing.signal.aborted) {
        this.markNew(kind, startedAt);
      }
      const report: RescanReport = {
        kind,
        startedAt,
        finishedAt: Date.now(),
        outcome,
        counts,
        held,
        unreachable,
        newTitles: counts.added > 0 && this.db.open ? countNew(this.db, kind) : 0,
      };
      this.lastRescan[kind] = report;
      this.changes[kind] = null;
      if (!this.closing.signal.aborted && this.db.open) {
        this.emit('status', this.status());
      }
      return report;
    });
  }

  /** Films, or shows, of a scan that found files are what `is:new` finds from now on. */
  private markNew(kind: FolderKind, startedAt: number): void {
    this.settings.setNewSince(kind, startedAt);
  }

  private startRunning(rootId: number, rescan: RescanProgress | null): RunningScan {
    this.checking?.abort();
    const running: RunningScan = {
      rootId,
      controller: new AbortController(),
      progress: { rootId, phase: 'listing', done: 0, total: 0 },
      rescan,
    };
    this.running = running;
    this.emit('status', this.status());
    return running;
  }

  private finishRunning(): void {
    this.running = null;
    if (!this.closing.signal.aborted && this.db.open) {
      this.emit('rootsChanged', null);
      this.titlesChanged(null);
    }
  }

  /**
   * Scans `root` as part of `running`, then proposes films for what it found and reads the running
   * times of its new files.
   */
  private async scanOne(
    root: RootRecord,
    running: RunningScan,
    force: boolean,
  ): Promise<ScanReport> {
    running.progress = { rootId: root.id, phase: 'listing', done: 0, total: 0 };
    this.emit('status', this.status());
    const report = await scan(
      {
        files: this.files,
        roots: this.roots,
        disk: this.disk,
        now: Date.now,
        onProgress: (progress) => {
          running.progress = progress;
          this.reportProgress();
        },
      },
      root,
      { force, signal: running.controller.signal },
    );
    if (report.outcome !== 'held' && !this.closing.signal.aborted && this.db.open) {
      this.propose();
    }
    if (report.outcome === 'done' && !this.closing.signal.aborted) {
      await this.probe(root, running);
    }
    return report;
  }

  /** Lists the folders of `kind` that were scanned before, and keeps what changed in them. */
  private async checkFolders(kind: FolderKind): Promise<void> {
    const controller = new AbortController();
    this.checking = controller;
    const total: { -readonly [K in keyof SurveyCounts]: number } = {
      added: 0,
      changed: 0,
      moved: 0,
      gone: 0,
      returned: 0,
    };
    let unreachable = 0;
    let unscanned = 0;
    try {
      for (const root of this.roots.ofKind(kind)) {
        if (this.roots.lastScan(root.id) === null) {
          unscanned++;
          continue;
        }
        const found = await survey({ files: this.files, disk: this.disk }, root, controller.signal);
        if (controller.signal.aborted || this.closing.signal.aborted || !this.db.open) {
          return;
        }
        if (found === null) {
          unreachable++;
          continue;
        }
        for (const key of Object.keys(total) as (keyof SurveyCounts)[]) {
          total[key] += found[key];
        }
      }
    } catch (error) {
      if (!controller.signal.aborted) {
        log.warn('Cannot check the folders for changes:', error);
      }
      return;
    } finally {
      if (this.checking === controller) {
        this.checking = null;
      }
    }
    this.changes[kind] = { kind, checkedAt: Date.now(), ...total, unreachable, unscanned };
    if (!this.closing.signal.aborted && this.db.open) {
      this.emit('status', this.status());
    }
  }

  /**
   * Reads the running time and the picture size of the files of `root` that have none yet. A file
   * that cannot be read as a video is left without, and not tried again until its content changes.
   * Stopping the scan stops this too: the next scan carries on.
   */
  private async probe(root: RootRecord, running: RunningScan): Promise<void> {
    const pending = this.files.unprobed(root.id);
    const { signal } = running.controller;
    const isAborted = (): boolean => signal.aborted;
    this.probeUnavailable = false;
    let done = 0;
    const queue = pending[Symbol.iterator]();
    const work = async (): Promise<void> => {
      for (const file of queue) {
        if (isAborted() || this.probeUnavailable) {
          return;
        }
        const filePath = toAbsolute(root.path, file.relPath);
        const info = await this.disk.probe(filePath, signal).catch((error: unknown) => {
          if (error instanceof ProbeUnavailableError) {
            this.probeUnavailable = true;
            log.warn(error.message, 'Running times are not read.');
          } else if (error instanceof ProbeTransientError) {
            if (!isAborted()) {
              // Transient timeout or lock: leave unprobed so the next scan tries again.
              log.warn(`Cannot read ${filePath} right now: ${error.message}`);
            }
            return 'skip' as const;
          } else if (!isAborted()) {
            // The last line of what ffprobe wrote says why; the rest is its command line.
            const why = (error instanceof Error ? error.message : String(error)).trim();
            log.warn(`Cannot read ${filePath} as a video: ${why.split('\n').at(-1) ?? ''}`);
            return NO_MEDIA_INFO;
          }
          return null;
        });
        if (info === null || isAborted() || !this.db.open) {
          return;
        }
        if (info !== 'skip') {
          this.files.setMedia(file.id, info, Date.now());
        }
        running.progress = {
          rootId: root.id,
          phase: 'probing',
          done: ++done,
          total: pending.length,
        };
        this.reportProgress();
      }
    };
    await Promise.all(Array.from({ length: PROBES_AT_ONCE }, work));
  }

  /** Tells the windows how far the scan is, and now and then to list what it added. */
  private reportProgress(): void {
    if (this.closing.signal.aborted || !this.db.open) {
      return;
    }
    const now = Date.now();
    if (now - this.statusSentAt >= STATUS_INTERVAL_MS) {
      this.statusSentAt = now;
      this.emit('status', this.status());
    }
    if (now - this.refreshSentAt >= REFRESH_INTERVAL_MS) {
      this.refreshSentAt = now;
      this.emit('filesChanged', { ids: null });
      this.emit('titlesChanged', { ids: null });
    }
  }

  /** Takes a frame from file `id` (see `LibraryApi.takeFrame`). */
  private takeFrame(id: number): Promise<string> {
    return this.runAsync(async () => {
      const file = this.files.get(id);
      if (file === undefined) {
        throw new Error('This file is no longer in the catalog.');
      }
      const filePath = file.missingSince === null ? this.resolvePath(id) : null;
      if (filePath === null) {
        throw new Error('Cannot take a frame: this file is not on disk.');
      }
      const durationMs = this.files.summaries([id])[0]?.durationMs ?? null;
      try {
        return await this.frames.take(file.signature, (signal) =>
          this.disk.frame(filePath, durationMs, signal),
        );
      } catch (error) {
        if (!this.closing.signal.aborted) {
          log.warn(
            `No frame of ${filePath}:`,
            error instanceof Error ? (error.cause ?? error.message) : error,
          );
        }
        throw error;
      }
    });
  }

  private resolvePath(id: number): string | null {
    if (!this.db.open) {
      return null;
    }
    const file = this.files.get(id);
    const root = file === undefined ? undefined : this.roots.get(file.rootId);
    if (file === undefined || root === undefined) {
      return null;
    }
    const absolute = toAbsolute(root.path, file.relPath);
    return existsSync(absolute) ? absolute : null;
  }
}
