/** Data shared by the catalogue worker, the main process and the renderer. */

/**
 * What a listed folder holds: its files become films, or the episodes of series. Each kind is
 * scanned on its own: rescanning the film folders never reads a folder of series.
 */
export type FolderKind = 'films' | 'series';

export const FOLDER_KINDS: readonly FolderKind[] = ['films', 'series'];

/** A folder the user listed: only what lies below such a folder is ever looked at. */
export interface LibraryRoot {
  readonly id: number;
  /** Absolute path on this computer. */
  readonly path: string;
  readonly kind: FolderKind;
  /** The folder can be reached now; `false` while its drive is unplugged, for instance. */
  readonly online: boolean;
  /** Files known below it, missing ones included. */
  readonly fileCount: number;
  readonly missingCount: number;
  /** The last scan of the folder, whatever its outcome; `null` before the first one. */
  readonly lastScan: ScanReport | null;
}

/**
 * `missing`: not found by the last scan of its folder; it stays in the catalogue. `unreadable`: on
 * disk, but its content could not be read, so it has no signature yet.
 */
export type FileState = 'present' | 'missing' | 'unreadable';

/** A video file, as the list shows it. */
export interface FileSummary {
  readonly id: number;
  readonly rootId: number;
  /** Its folder below the listed folder, `/`-separated; empty at the top. */
  readonly dir: string;
  readonly name: string;
  /** Lower-case, without the dot. */
  readonly ext: string;
  readonly size: number;
  readonly mtimeMs: number;
  readonly state: FileState;
  /** Another file on disk has the same content. */
  readonly duplicate: boolean;
  /** Its running time and picture size; `null` until a scan has read them. */
  readonly durationMs: number | null;
  readonly width: number | null;
  readonly height: number | null;
  /**
   * What it is a file of: a film, or a show (an episode of it, or an extra of the show); `null`
   * when it is a file of neither.
   */
  readonly titleKind: 'film' | 'show' | null;
  /** The film, or the show; `null` when it has none. */
  readonly titleId: number | null;
  /** `Iron Tide`; `Harbor Street · S05E20 The Rainstorms` for an episode. */
  readonly titleName: string | null;
  /** The file of the frame taken from it, in the folder of frames; `null` until one is asked for. */
  readonly frame: string | null;
}

export type SortField = 'name' | 'folder' | 'modified' | 'size';
export type SortDirection = 'asc' | 'desc';

export interface SortOrder {
  readonly field: SortField;
  readonly direction: SortDirection;
}

export interface SearchRequest {
  readonly query: string;
  readonly sort: SortOrder;
}

export interface SearchResult {
  /** Ids of the matching files, in display order. */
  readonly ids: Int32Array;
  readonly elapsedMs: number;
}

/**
 * Where a value of the catalogue comes from: read from the name of a file or of a folder, typed by
 * the user, or looked up on TMDb. What the user typed is never written over.
 */
export type Source = 'file' | 'folder' | 'user' | 'tmdb';

/** `proposed`: made by the app from the names of files, and not looked at by the user yet. */
export type TitleStatus = 'proposed' | 'confirmed';

/** `missing`: none of its files is on disk now. `none`: it has no file. */
export type Availability = 'present' | 'missing' | 'none';

/** A film, as the list shows it. */
export interface TitleSummary {
  readonly id: number;
  readonly name: string;
  readonly year: number | null;
  readonly status: TitleStatus;
  readonly seen: boolean;
  /** 1 to 5; `null` when not rated. */
  readonly rating: number | null;
  /** Who directed, in one text: `Paul Keller, Liam Keller`. */
  readonly directors: string;
  /** The running time of its longest copy; `null` until a scan has read it. */
  readonly durationMs: number | null;
  /** Its copies; one split over several files counts once. */
  readonly copies: number;
  readonly extras: number;
  readonly availability: Availability;
  readonly addedAt: number;
  /** Why it was found, when not by its name: `Claire Bennett as Clara Moss`. */
  readonly match: string | null;
  /** The file of its poster in the folder of posters; `null` when it has none. */
  readonly poster: string | null;
  /** When it was last looked up: a poster downloaded again is shown anew. */
  readonly lookedUpAt: number | null;
}

export type CreditRole = 'director' | 'actor';

export interface Credit {
  readonly role: CreditRole;
  readonly name: string;
  /** Who is played, as plain text; empty for a director, or when not known. */
  readonly character: string;
}

/** The cast of a film is its first names on the bill, not all of them. */
export const MAX_CAST = 10;

/** A file of a film. */
export interface TitleFile {
  readonly file: FileSummary;
  /** Not the film itself: a trailer, a sample, an interview. */
  readonly extra: boolean;
  /** 1, 2…: this copy is split over several files, and this is one of them. */
  readonly part: number | null;
  /** What tells this copy from the others: `Final Cut 1080p BluRay`; may be empty. */
  readonly version: string;
}

/** All the catalogue knows of a film. */
export interface TitleDetail {
  readonly id: number;
  readonly name: string;
  readonly nameSource: Source;
  /** Its title where it was made, when it differs; else empty. */
  readonly originalName: string;
  /** Other titles it is found by. */
  readonly otherNames: readonly string[];
  readonly year: number | null;
  readonly yearSource: Source | null;
  readonly status: TitleStatus;
  readonly seen: boolean;
  readonly rating: number | null;
  readonly note: string;
  /** Directors, then the cast in the order of the bill. */
  readonly credits: readonly Credit[];
  /** Its copies, then its extras. */
  readonly files: readonly TitleFile[];
  /** The film on TMDb that the user said this one is; `null` when it was not looked up. */
  readonly tmdbId: number | null;
  /** Its id on IMDb (`tt0104120`), as TMDb gives it. */
  readonly imdbId: string | null;
  /** How long it runs according to TMDb, in minutes. */
  readonly runtimeMin: number | null;
  /** The file of its poster in the folder of posters; `null` when it has none. */
  readonly poster: string | null;
  /** When it was last looked up. */
  readonly lookedUpAt: number | null;
  /** Why a lookup of many films left it to be looked up by hand; `null` once it is. */
  readonly lookupMiss: LookupMiss | null;
}

/** What is looked up on TMDb: films, or shows. */
export type LookupSubject = 'film' | 'show';

/**
 * Why a lookup of many films did not give a film what TMDb knows of it, and listed it to review.
 * `no-year`: it has no year, and was not sent. `not-found`: TMDb has no film by its title in its
 * year. `no-exact`: TMDb has films by titles like it, but none by exactly its title in its year.
 * `several`: TMDb has more than one film by exactly its title in its year. A show is sent without
 * a year when it has none, and the year counts only when it has one.
 */
export type LookupMiss = 'no-year' | 'not-found' | 'no-exact' | 'several';

/** What a lookup of many films, or shows, would do with those it is given. */
export interface LookupPlan {
  /** Those never looked up: the others are left as they are. */
  readonly titles: number;
  /** Of these, the films without a year: they are not sent, and are listed to review. */
  readonly withoutYear: number;
}

/** A lookup of many films, or shows, under way. */
export interface LookupProgress {
  readonly subject: LookupSubject;
  /** Films done so far, of `total`. */
  readonly done: number;
  readonly total: number;
  /** Given what TMDb knows of them. */
  readonly matched: number;
  /** Listed to review. */
  readonly missed: number;
}

/** What a lookup of many films, or shows, did. */
export interface LookupReport {
  readonly subject: LookupSubject;
  readonly startedAt: number;
  readonly finishedAt: number;
  /**
   * `cancelled`: stopped when asked. `failed`: stopped by what every lookup would meet, as a key
   * TMDb refuses: `error` says what.
   */
  readonly outcome: 'done' | 'cancelled' | 'failed';
  readonly done: number;
  readonly total: number;
  readonly matched: number;
  readonly missed: number;
  /** TMDb answered with an error for these: they were left as they were. */
  readonly failed: number;
  readonly error: string | null;
}

/** What a film is looked up by: this, and nothing else of the catalogue, is sent to TMDb. */
export interface LookupQuery {
  readonly name: string;
  readonly year: number | null;
}

/** A film of TMDb that may be the one looked up. Shown to choose from, and not kept. */
export interface LookupCandidate {
  readonly tmdbId: number;
  /** Its title in the language of lookups. */
  readonly title: string;
  readonly originalTitle: string;
  readonly year: number | null;
  readonly overview: string;
  /** A small picture of its poster, as a `data:` URL; `null` when it has none. */
  readonly poster: string | null;
}

/** The languages TMDb is asked for titles and summaries in. */
export const LOOKUP_LANGUAGES = [
  { code: 'en-US', name: 'English' },
  { code: 'fr-FR', name: 'Français' },
  { code: 'de-DE', name: 'Deutsch' },
  { code: 'es-ES', name: 'Español' },
  { code: 'it-IT', name: 'Italiano' },
  { code: 'pt-PT', name: 'Português' },
  { code: 'nl-NL', name: 'Nederlands' },
] as const;

export type LookupLanguage = (typeof LOOKUP_LANGUAGES)[number]['code'];

/**
 * Whether a key for TMDb is known, and where it is kept: `saved` on this computer, encrypted by
 * the system; `session` in memory until the app closes, when the system cannot encrypt it.
 */
export interface LookupKeyStatus {
  readonly kept: 'none' | 'saved' | 'session';
}

/** What the user changes of a film; what is left out stays as it is. */
export interface TitlePatch {
  readonly name?: string;
  readonly originalName?: string;
  readonly otherNames?: readonly string[];
  readonly year?: number | null;
  readonly status?: TitleStatus;
  readonly seen?: boolean;
  readonly rating?: number | null;
  readonly note?: string;
}

export interface TitleFilePatch {
  readonly extra?: boolean;
  readonly part?: number | null;
  readonly version?: string;
}

/** A show of the series folders, as the list shows it. */
export interface ShowSummary {
  readonly id: number;
  readonly name: string;
  readonly year: number | null;
  readonly status: TitleStatus;
  readonly rating: number | null;
  /** How many episodes it has, and how many of them were seen. */
  readonly episodes: number;
  readonly seen: number;
  /** How many seasons its episodes are in; specials and episodes without one apart. */
  readonly seasons: number;
  /** Of the copies of its episodes. */
  readonly availability: Availability;
  readonly addedAt: number;
  /** Why it was found, when not by its name: `S05E20 The Rainstorms`. */
  readonly match: string | null;
}

/** An episode of a show, with its files. */
export interface Episode {
  readonly id: number;
  /** 0 for specials; `null` when none is known. */
  readonly season: number | null;
  /** In its season, or among all the episodes of its show when it has none; `null`: none. */
  readonly number: number | null;
  /** `2014-05-08`: the day it was on, for the shows numbered by day. */
  readonly aired: string | null;
  /** Its title; empty when none is known. */
  readonly name: string;
  readonly nameSource: Source;
  readonly status: TitleStatus;
  readonly seen: boolean;
  readonly rating: number | null;
  readonly note: string;
  /** The running time of its longest copy; `null` until a scan has read it. */
  readonly durationMs: number | null;
  readonly availability: Availability;
  /** Its copies, then its extras (samples). */
  readonly files: readonly TitleFile[];
  /** The last lookup of its show found it on TMDb. */
  readonly lookedUp: boolean;
}

/** All the catalogue knows of a show. */
export interface ShowDetail {
  readonly id: number;
  readonly name: string;
  readonly nameSource: Source;
  readonly year: number | null;
  readonly yearSource: Source | null;
  readonly status: TitleStatus;
  readonly rating: number | null;
  readonly note: string;
  /** Who created it (as `director`), then its regular cast, as a lookup gave them. */
  readonly credits: readonly Credit[];
  /** By season, specials first, those without a season last; by number, then day, then name. */
  readonly episodes: readonly Episode[];
  /** What lies in its Extras folders, its trailers and interviews. */
  readonly extras: readonly TitleFile[];
  /** The show on TMDb that the user said this one is; `null` when it was not looked up. */
  readonly tmdbId: number | null;
  readonly imdbId: string | null;
  /** The file of its poster in the folder of posters; `null` when it has none. */
  readonly poster: string | null;
  /** When it was last looked up. */
  readonly lookedUpAt: number | null;
  /** Why a lookup of many shows left it to be looked up by hand; `null` once it is. */
  readonly lookupMiss: LookupMiss | null;
}

/** What the user changes of an episode; what is left out stays as it is. */
export interface EpisodePatch {
  readonly season?: number | null;
  readonly number?: number | null;
  readonly aired?: string | null;
  readonly name?: string;
  readonly seen?: boolean;
  readonly rating?: number | null;
  readonly note?: string;
}

export type TitleSortField = 'name' | 'year' | 'added';

export interface TitleSortOrder {
  readonly field: TitleSortField;
  readonly direction: SortDirection;
}

export interface TitleSearchRequest {
  readonly query: string;
  readonly sort: TitleSortOrder;
}

/** A row of the list of people: someone a film or a show credits. */
export interface PersonSummary {
  readonly id: number;
  readonly name: string;
  /** The other spellings of their name, which find them too. */
  readonly otherNames: readonly string[];
  /** How many films they directed, and played in. */
  readonly directed: number;
  readonly played: number;
  /** How many shows they created or are in. */
  readonly shows: number;
  /** A lookup credited them: TMDb knows who they are. */
  readonly lookedUp: boolean;
}

/** What a person is to a film or a show. */
export interface PersonCredit {
  readonly titleId: number;
  readonly kind: 'film' | 'show';
  readonly name: string;
  readonly year: number | null;
  /** `director` is who created a show. */
  readonly role: CreditRole;
  /** Who they play; empty for a director, or when not known. */
  readonly character: string;
}

/** A person with the films and shows they are credited in, by year. */
export interface PersonDetail extends PersonSummary {
  readonly credits: readonly PersonCredit[];
}

/** What the user changes of a person: their name, and their other spellings, one each. */
export interface PersonPatch {
  readonly name?: string;
  readonly otherNames?: readonly string[];
}

/** How films are shown: one per row with their details, or as a grid of posters. */
export type TitleView = 'details' | 'grid';

export const TITLE_VIEWS: readonly TitleView[] = ['details', 'grid'];

export interface Settings {
  /** Of the list of files. */
  readonly sort: SortOrder;
  /** Of the list of films. */
  readonly titleSort: TitleSortOrder;
  /** Of the films. */
  readonly titleView: TitleView;
  /** The language TMDb is asked for titles and summaries in. */
  readonly lookupLanguage: LookupLanguage;
  /** When the app opens, list the film folders to tell what changed since their last scan. */
  readonly checkAtLaunch: boolean;
}

export const DEFAULT_SETTINGS: Settings = {
  sort: { field: 'name', direction: 'asc' },
  titleSort: { field: 'name', direction: 'asc' },
  titleView: 'details',
  lookupLanguage: 'en-US',
  checkAtLaunch: true,
};

/**
 * `listing`: walking the folder. `reading`: computing the signature of new and changed files.
 * `probing`: reading the running time and picture size of the files that have none yet.
 */
export type ScanPhase = 'listing' | 'reading' | 'saving' | 'probing';

export interface ScanProgress {
  readonly rootId: number;
  readonly phase: ScanPhase;
  /** Files read so far, of `total`; both 0 while listing. */
  readonly done: number;
  readonly total: number;
}

/** What a scan found, each video file on disk counted once. */
export interface ScanCounts {
  /** Video files found on disk. */
  readonly found: number;
  /** Same path, size and date as before: not opened. */
  readonly unchanged: number;
  /** New to the catalogue. */
  readonly added: number;
  /** Among `added`: copies of a file that is still on disk elsewhere. */
  readonly duplicates: number;
  /** Renamed or moved since the last scan, and recognised: they keep what the catalogue knows. */
  readonly moved: number;
  /** Same path, other content. */
  readonly changed: number;
  /** Missing files found again where they were. */
  readonly returned: number;
  /** No longer found: they stay in the catalogue, marked missing. */
  readonly missing: number;
  /** On disk, but their content could not be read. */
  readonly unreadable: number;
}

export const NO_COUNTS: ScanCounts = {
  found: 0,
  unchanged: 0,
  added: 0,
  duplicates: 0,
  moved: 0,
  changed: 0,
  returned: 0,
  missing: 0,
  unreadable: 0,
};

/**
 * Why a scan wrote nothing and waits for a confirmation. `other-volume`: the folder is on another
 * disk than at its last scan. `mostly-missing`: most of the files known below it are not there.
 * Either way the disk may be the wrong one, or not fully readable, rather than the files gone.
 */
export type ScanHold = 'other-volume' | 'mostly-missing';

/** `held`: nothing was written, see `ScanReport.hold`. `cancelled`: what was read so far is kept. */
export type ScanOutcome = 'done' | 'cancelled' | 'held';

export interface ScanProblem {
  /** Path below the listed folder, `/`-separated. */
  readonly path: string;
  readonly message: string;
}

export interface ScanReport {
  readonly rootId: number;
  readonly startedAt: number;
  readonly finishedAt: number;
  readonly outcome: ScanOutcome;
  readonly hold: ScanHold | null;
  /** For a held scan: what it would do. For a cancelled one: what it did before it stopped. */
  readonly counts: ScanCounts;
  /** The first files that could not be read. */
  readonly problems: readonly ScanProblem[];
}

/** How many problems a scan report lists at most; `ScanCounts.unreadable` counts them all. */
export const MAX_SCAN_PROBLEMS = 50;

/**
 * What changed in the folders of one kind since their last scan, as a listing of them tells it: no
 * file was opened and nothing was written. A file moved in a way that only its content tells, to
 * another disk for instance, counts as one new and one gone until a scan recognises it.
 */
export interface FolderChanges {
  readonly kind: FolderKind;
  readonly checkedAt: number;
  /** At a path the catalogue does not know. */
  readonly added: number;
  /** At a known path, with another size or date. */
  readonly changed: number;
  /** Renamed or moved on the same disk: recognised by the listing already. */
  readonly moved: number;
  /** No longer where they were. */
  readonly gone: number;
  /** Missing files that are back where they were. */
  readonly returned: number;
  /** Folders that could not be reached: their drive is unplugged, say. */
  readonly unreachable: number;
  /** Folders never scanned: they were not listed. */
  readonly unscanned: number;
}

/** A rescan under way: the folders of one kind, scanned one after the other. */
export interface RescanProgress {
  readonly kind: FolderKind;
  /** The folder being scanned, from 1, of `folders`. */
  readonly folder: number;
  readonly folders: number;
}

/** What a rescan of the folders of one kind did. */
export interface RescanReport {
  readonly kind: FolderKind;
  readonly startedAt: number;
  readonly finishedAt: number;
  /** `cancelled`: stopped before its end; what it did not reach is as it was. */
  readonly outcome: 'done' | 'cancelled';
  /** What the scans of its folders found, added up. A held scan changed nothing and counts none. */
  readonly counts: ScanCounts;
  /** Folders whose scan was held for a confirmation (see `ScanHold`): nothing changed in them. */
  readonly held: readonly string[];
  /** Folders that could not be reached. */
  readonly unreachable: readonly string[];
  /** Films, or shows, it made or gave a new file to: what `is:new` finds. */
  readonly newTitles: number;
}

export interface LibraryStatus {
  /** The scan under way, if any: one folder at a time. */
  readonly scan: ScanProgress | null;
  /** The rescan that scan is part of, if any. */
  readonly rescan: RescanProgress | null;
  /** What the check at launch found, for each kind; `null` when not checked, or since scanned. */
  readonly changes: Readonly<Record<FolderKind, FolderChanges | null>>;
  /** The last rescan of each kind since the app opened. */
  readonly lastRescan: Readonly<Record<FolderKind, RescanReport | null>>;
  readonly fileCount: number;
  readonly missingCount: number;
  /** Films. */
  readonly titleCount: number;
  /** Shows of the series folders. */
  readonly showCount: number;
  /**
   * The last scan could not read running times: ffprobe, which reads them, was not found on this
   * computer.
   */
  readonly probeUnavailable: boolean;
  /** A key for TMDb is known: films can be looked up. */
  readonly lookupReady: boolean;
  /** The lookup of many films under way, if any. */
  readonly lookups: LookupProgress | null;
  /** The last lookup of many films since the app opened. */
  readonly lastLookups: LookupReport | null;
}

/** What an export wrote. */
export interface ExportSummary {
  readonly path: string;
  /** Films. */
  readonly titles: number;
  readonly shows: number;
  readonly files: number;
}
