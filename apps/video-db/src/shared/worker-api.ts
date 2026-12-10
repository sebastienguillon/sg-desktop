import type {
  Credit,
  EpisodePatch,
  ExportSummary,
  FileSummary,
  FolderKind,
  LibraryRoot,
  LibraryStatus,
  LookupCandidate,
  LookupPlan,
  LookupQuery,
  LookupReport,
  LookupSubject,
  PersonDetail,
  PersonPatch,
  PersonSummary,
  RescanReport,
  ScanReport,
  SearchRequest,
  SearchResult,
  Settings,
  ShowDetail,
  ShowSummary,
  TitleDetail,
  TitleFilePatch,
  TitlePatch,
  TitleSearchRequest,
  TitleSummary,
} from './model';
import { MESSAGE_PREFIX, PRODUCT_NAME } from './product';

export interface ScanOptions {
  /** Apply a scan that would otherwise be held (see `ScanHold`): the user confirmed it. */
  readonly force?: boolean;
}

/** Served by the catalog worker to the renderer, over a MessagePort that bypasses the main process. */
export interface LibraryApi {
  readonly search: (request: SearchRequest) => SearchResult;
  readonly getFiles: (ids: readonly number[]) => readonly FileSummary[];
  /**
   * Takes a frame from file `id`, a tenth of the way into it, with ffmpeg, and keeps it in the
   * app's data (`FileSummary.frame`); nothing is written beside the file. Resolves with the file of
   * the frame, at once when one was taken before from the same content; rejects, saying why, when
   * the file is not on disk, ffmpeg is not there, or no frame can be read.
   */
  readonly takeFrame: (id: number) => string;
  /** Ids of the films that match, in display order. */
  readonly searchTitles: (request: TitleSearchRequest) => SearchResult;
  /** Rows of the list of films; `query` is what they were searched with, to say why they match. */
  readonly getTitles: (ids: readonly number[], query: string) => readonly TitleSummary[];
  readonly getTitle: (id: number) => TitleDetail | null;
  /** Changes what the user typed of a film. A new name or year confirms it, as new credits do. */
  readonly updateTitle: (id: number, patch: TitlePatch) => void;
  /** Replaces the directors and the cast of a film; of the cast, the first `MAX_CAST` are kept. */
  readonly setCredits: (id: number, credits: readonly Credit[]) => void;
  /** Changes what a file is to its film: a copy, a part, an extra. */
  readonly updateTitleFile: (titleId: number, fileId: number, patch: TitleFilePatch) => void;
  /**
   * Gives a file to another film, taking it from `fromId` when it has one. `toId` `null`: to a new
   * film of its own, named after the file; for a file of an episode, to a new episode of its show.
   * Resolves with the id of the title it went to.
   */
  readonly moveFile: (fileId: number, fromId: number | null, toId: number | null) => number;
  /** Makes one film of two: `intoId` gets the files of `fromId`, and what it lacks; `fromId` goes. */
  readonly mergeTitles: (fromId: number, intoId: number) => void;
  /**
   * Takes a film, a show with its episodes, or an episode out of the catalog. Its files stay
   * listed, without a title.
   */
  readonly deleteTitle: (id: number) => void;
  /** Ids of the shows that match, by name; `query` as for films, matched by a show or an episode. */
  readonly searchShows: (request: TitleSearchRequest) => SearchResult;
  /** Rows of the list of shows; `query` is what they were searched with, to say why they match. */
  readonly getShows: (ids: readonly number[], query: string) => readonly ShowSummary[];
  /** A show with its episodes and their files; its name, year, rating and note change with `updateTitle`. */
  readonly getShow: (id: number) => ShowDetail | null;
  /** Changes what the user typed of an episode. A new place in its show or a new name confirms it. */
  readonly updateEpisode: (id: number, patch: EpisodePatch) => void;
  /** Says that the episodes `ids` were seen, or not: a whole season at once. */
  readonly setEpisodesSeen: (ids: readonly number[], seen: boolean) => void;
  /**
   * Gives episodes `ids` to show `to`, or to a new show called so when `to` is a name. Shows left
   * without episodes or files go. Resolves with the id of the show they went to.
   */
  readonly moveEpisodes: (ids: readonly number[], to: number | string) => number;
  /**
   * Names of people of the catalog that hold `text`, in their name or another of their spellings,
   * the most credited first.
   */
  readonly suggestPeople: (text: string) => readonly string[];
  /**
   * Ids of the people credited in the catalog that match `query`, by name: its words in their
   * name or another of their spellings, `-word`, `"quoted words"`, `is:director`, `is:actor`,
   * `is:lookedup`.
   */
  readonly searchPeople: (query: string) => SearchResult;
  readonly getPeople: (ids: readonly number[]) => readonly PersonSummary[];
  readonly getPerson: (id: number) => PersonDetail | null;
  /**
   * Renames a person, everywhere they are credited, or replaces their other spellings. A name that
   * was one of their other spellings swaps places with the one they had.
   */
  readonly updatePerson: (id: number, patch: PersonPatch) => void;
  /**
   * Makes two people one: `intoId` keeps its name and takes the credits of `fromId`, whose name and
   * other spellings become other spellings of it; `fromId` goes.
   */
  readonly mergePeople: (fromId: number, intoId: number) => void;
  /**
   * Asks TMDb for the films that film `id` may be, by `query`, or by its name and year when there
   * is none. Only the name and the year go out, and only when this is called. Rejects, saying why,
   * when no key is known, TMDb refuses it or cannot be reached.
   */
  readonly findMatches: (id: number, query?: LookupQuery) => readonly LookupCandidate[];
  /**
   * Says that film `id` is the film `tmdbId` of TMDb, and takes from there its year, directors,
   * cast and poster. What the user typed stays. The film keeps its name unless TMDb spells the
   * same name better; with `rename` it takes the title TMDb gives.
   */
  readonly applyMatch: (id: number, tmdbId: number, rename: boolean) => void;
  /** What `lookUpMany` would do with the films, or shows, `ids`. Nothing is sent. */
  readonly planLookups: (ids: readonly number[], subject: LookupSubject) => LookupPlan;
  /**
   * Looks up on TMDb those of films `ids` that were never looked up, one after the other, by their
   * name and year. A film is given what TMDb knows of it when TMDb has exactly one film by exactly
   * its title in its year; it stays proposed, as the user did not choose. The others are listed to
   * review (`TitleDetail.lookupMiss`); those without a year are not sent. Resolves with what it did
   * once it has ended; rejects when no key is known, or titles are being looked up already.
   *
   * Shows `ids` are looked up likewise, by their name, and their year when they have one; a show
   * that TMDb surely has is given what it knows of it, and its episodes their titles.
   */
  readonly lookUpMany: (ids: readonly number[], subject: LookupSubject) => LookupReport;
  /** Stops the lookup of many films, or shows, after the one being looked up. */
  readonly cancelLookups: () => void;
  readonly listRoots: () => readonly LibraryRoot[];
  /** Lists a folder of films or series. It is not scanned: `scanRoot` does that, when asked. */
  readonly addRoot: (path: string, kind: FolderKind) => LibraryRoot;
  /** Takes a folder off the list, and its files out of the catalog. */
  readonly removeRoot: (id: number) => void;
  /**
   * Scans a folder now and resolves with what it found, once the scan has ended. Nothing else ever
   * reads the folder. Rejects, saying why, when the folder cannot be reached or a scan is running.
   */
  readonly scanRoot: (id: number, options?: ScanOptions) => ScanReport;
  /**
   * Scans every folder of `kind`, one after the other, and no other folder. A folder that cannot be
   * reached is passed over, and one whose scan is held is left as it was: the report says which.
   */
  readonly rescan: (kind: FolderKind) => RescanReport;
  /** Stops the scan under way, and the rescan it is part of; what it read so far is kept. */
  readonly cancelScan: () => void;
  readonly getStatus: () => LibraryStatus;
  readonly getSettings: () => Settings;
  readonly updateSettings: (patch: Partial<Settings>) => Settings;
}

export interface LibraryEvents {
  readonly status: LibraryStatus;
  /** Files were added, removed or changed; `ids` is `null` when the change is too broad to list. */
  readonly filesChanged: { readonly ids: readonly number[] | null };
  /** The list of folders, or what is known of one, changed. */
  readonly rootsChanged: null;
  /**
   * Films, shows or episodes were added, removed or changed; `ids` is `null` when the change is too
   * broad to list.
   */
  readonly titlesChanged: { readonly ids: readonly number[] | null };
}

/** Native addon self-check reported during packaged boot smoke tests. */
export interface WorkerSmokeReport {
  readonly sqliteVersion: string;
}

/** Served by the worker to the main process, over the utility process' parent port. */
export interface WorkerHostApi {
  /** Path of a file that is on disk, to open or reveal it; `null` otherwise. */
  readonly resolvePath: (id: number) => string | null;
  /** Writes all of the catalog to `file`, as JSON. */
  readonly exportCatalog: (file: string) => ExportSummary;
  /**
   * Asks TMDb whether it takes `key`. Resolves with `null` when it does, else with why not. Nothing
   * of the catalog is sent.
   */
  readonly checkLookupKey: (key: string) => string | null;
  /**
   * The key that lookups use from now on; `null` for none. The worker keeps it in memory alone: the
   * main process stores it.
   */
  readonly setLookupKey: (key: string | null) => void;
  readonly smokeCheck: () => WorkerSmokeReport;
  readonly shutdown: () => void;
}

/** Control message (main → worker) that carries a fresh renderer MessagePort. */
export const RENDERER_PORT_MESSAGE = `${MESSAGE_PREFIX}:renderer-port`;

/**
 * Exit code of the worker when the catalog was made by a newer version of the app: the main
 * process says so and quits instead of starting the worker again. Apart from the codes Node.js
 * exits with by itself (1 to 13, and above 128 for a signal).
 */
export const NEWER_CATALOG_EXIT_CODE = 100;

/**
 * What the user is told of a catalog made by a newer version of the app: the message of the
 * worker's error for it, which goes to its log, and what the main process shows before it quits.
 */
export const NEWER_CATALOG_MESSAGE = `This catalog was made by a newer version of ${PRODUCT_NAME}. Update ${PRODUCT_NAME} to open it.`;
