import { foldText, nameKey } from '../text/fold';
import type { ParsedEpisode } from './parse-episode';
import { parseEpisode, readShowFolder, seasonOfFolder, settleLeading } from './parse-episode';
import { parseName } from './parse-name';
import type { NamedFile, ProposedFile } from './propose';
import { baseName, peopleOf } from './propose';

/** An episode as the names of its files tell it. */
export interface ProposedEpisode {
  /** 0 for specials; `null` when nothing tells. */
  readonly season: number | null;
  /** In its season, or among all the episodes of its show when it has no season; `null`: none. */
  readonly number: number | null;
  /** `2014-05-08`: the day it was shown, for the shows numbered by day; `null` for the others. */
  readonly aired: string | null;
  /** Its title; empty when no name gives one. */
  readonly name: string;
  /** Its copies, their parts, and its samples (as extras). */
  readonly files: readonly ProposedFile[];
}

/** A show as the names of its folder and its files tell it. */
export interface ProposedShow {
  /**
   * Where it is: the listed folder and the folder of the show below it; for files at the top of a
   * listed folder, the show their names give.
   */
  readonly key: string;
  readonly name: string;
  readonly year: number | null;
  /** Whether the name was read from a folder or from the names of files. */
  readonly source: 'folder' | 'file';
  readonly episodes: readonly ProposedEpisode[];
  /** Its own extras: what lies in its `Extras` folders, or says it is a trailer or an interview. */
  readonly extras: readonly number[];
}

const EXTRA_WORDS = new Set([
  'extra',
  'extras',
  'xtras',
  'bonus',
  'sample',
  'samples',
  'trailer',
  'trailers',
  'featurette',
  'featurettes',
  'interview',
  'interviews',
  'outtake',
  'outtakes',
  'blooper',
  'bloopers',
  'webisode',
  'webisodes',
  'deleted',
  'deleated',
  'backstage',
  'commentary',
  'promo',
  'promos',
]);
const EXTRA_PHRASES = ['deleted scene', 'making of', 'behind the scenes', 'gag reel'];
/** Words that make a folder below a show one of extras, besides those of `EXTRA_WORDS`. */
const EXTRA_FOLDER_WORDS = new Set([...EXTRA_WORDS, 'deleted', 'other', 'misc']);

interface Reading {
  readonly file: NamedFile;
  readonly parsed: ParsedEpisode;
  /** The season its folders say. */
  readonly folderSeason: number | null;
  readonly role: 'episode' | 'sample' | 'extra' | 'disc';
}

interface ShowFiles {
  readonly key: string;
  /** Its name as its folder gives it; empty when it is to be read from the names of its files. */
  readonly name: string;
  readonly year: number | null;
  readonly readings: Reading[];
  /** The words of its name, folded. */
  readonly words: ReadonlySet<string>;
}

/**
 * Groups the files of series folders into shows and their episodes, from their names and folders
 * alone:
 *
 * - a show is a folder at the top of a series folder, or below one named after a person
 *   (`Patel, Samir`); its name is the folder's, which spells the show better than files do
 *   (`stfv 1x1`); files at the very top are grouped by the show their names give;
 * - an episode is numbered by its name (see `parseEpisode`), its season given by its folder when its
 *   name gives none; files with the same numbers are copies of it, and a file numbered twice
 *   (`S05E20E21`) is a file of both;
 * - what lies in an `Extras`, `Bonus` or `Sample` folder, or is called a trailer or an interview,
 *   is an extra of the show; a sample of an episode is an extra of the episode;
 * - a file numbered by nothing is an episode without a number, named after it: a special, a film
 *   of the show; the files of a DVD folder are one.
 */
export function proposeEpisodes(files: readonly NamedFile[], maxYear: number): ProposedShow[] {
  const placed = files.map((file): Placed => {
    const segments = file.dir === '' ? [] : file.dir.split('/');
    const top = segments.length > 1 && peopleOf(segments[0]).length > 0 ? 1 : 0;
    return {
      file,
      segments,
      top,
      parsed: episodeOf(file, segments.slice(top), maxYear),
    };
  });
  const groups = groupFolders(placed, maxYear);
  const shows = new Map<string, ShowFiles>();
  for (const { file, segments, top, parsed } of placed) {
    const topFolder = segments.length > top ? segments.slice(0, top + 1).join('/') : null;
    const group = topFolder === null ? undefined : groups.get(`${file.rootId}:${topFolder}`);
    const inGroup = group?.shows.get(segments[top + 1] ?? '');
    let key: string;
    let named: { name: string; year: number | null };
    let inner: readonly string[];
    if (topFolder === null) {
      key = `${file.rootId}:#${nameKey(parsed.show === '' ? parsed.title : parsed.show)}`;
      named = { name: '', year: null };
      inner = [];
    } else if (group !== undefined && inGroup !== undefined) {
      key = `${file.rootId}:${topFolder}#${nameKey(inGroup)}`;
      named = {
        name: nameKey(inGroup).includes(nameKey(group.name)) ? inGroup : `${group.name} ${inGroup}`,
        year: readShowFolder(segments[top + 1] ?? '', maxYear).year,
      };
      inner = segments.slice(top + 2);
    } else {
      key = `${file.rootId}:${topFolder}`;
      named = readShowFolder(segments[top] ?? '', maxYear);
      inner = segments.slice(top + 1);
    }
    const show = shows.get(key) ?? {
      key,
      ...named,
      readings: [],
      words: new Set(foldText(named.name === '' ? parsed.show : named.name).split(' ')),
    };
    show.readings.push({
      file,
      parsed,
      folderSeason: seasonOfFolders(inner),
      role: roleOf(file, parsed, inner, show.words),
    });
    shows.set(key, show);
  }
  return Array.from(shows.values(), (show) => proposalOf(show, maxYear)).sort((a, b) =>
    a.name.localeCompare(b.name),
  );
}

/**
 * The episode a file is, as its name says, or as the folder of its release does when its name
 * numbers nothing: `North.Harbor.S20E13.1080p.WEB/3921c7da.mkv`.
 */
function episodeOf(file: NamedFile, folders: readonly string[], maxYear: number): ParsedEpisode {
  const parsed = parseEpisode(baseName(file), maxYear);
  if (parsed.numbers.length > 0 || parsed.leading !== null || parsed.aired !== null) {
    return parsed;
  }
  for (const folder of folders.toReversed()) {
    const release = parseEpisode(folder, maxYear);
    if (release.season !== null && release.numbers.length > 0) {
      return release;
    }
  }
  return parsed;
}

interface Placed {
  readonly file: NamedFile;
  readonly segments: readonly string[];
  /** Where the folder of its show is among `segments`: 1 below a folder named after a person. */
  readonly top: number;
  readonly parsed: ParsedEpisode;
}

/** A folder at the top that holds several shows, each in a folder of its own. */
interface Group {
  readonly name: string;
  /** The name of the show of each folder in it that holds one. */
  readonly shows: ReadonlyMap<string, string>;
}

/**
 * The folders at the top that hold several shows: `Starliner/1. First Voyage`,
 * `Starliner/3. Deep Orbit`; `Morning Desk/1997 - Live Morning Desk`. Their folders are
 * named after other shows than they are, and their episodes have the same numbers: two shows. A
 * folder for one episode or one season of the show is not another show (`Drift.US.S02E05…` in
 * `Drift` is), nor are two shows told apart by their names alone.
 */
function groupFolders(placed: readonly Placed[], maxYear: number): Map<string, Group> {
  const groups = new Map<string, Group>();
  const byTop = Map.groupBy(
    placed.filter(({ segments, top }) => segments.length > top + 1),
    ({ file, segments, top }) => `${file.rootId}:${segments.slice(0, top + 1).join('/')}`,
  );
  for (const [key, inside] of byTop) {
    const first = inside[0];
    if (first === undefined) {
      continue;
    }
    const name = readShowFolder(first.segments[first.top] ?? '', maxYear).name;
    const own = nameKey(name);
    const shows = new Map<string, string>();
    const numbers = new Map<string, Set<string>>();
    for (const { segments, top, parsed } of inside) {
      const folder = segments[top + 1] ?? '';
      const show = shows.get(folder) ?? showOfFolder(folder, own, maxYear);
      if (show === null) {
        continue;
      }
      shows.set(folder, show);
      const [number] = parsed.numbers;
      if (number !== undefined) {
        const episode = `${parsed.season ?? seasonOfFolders(segments.slice(top + 2)) ?? '-'}:${number}`;
        numbers.set(episode, (numbers.get(episode) ?? new Set()).add(nameKey(show)));
      }
    }
    const several = Array.from(numbers.values()).some((each) => each.size > 1);
    if (several) {
      groups.set(key, { name, shows });
    }
  }
  return groups;
}

/**
 * The show a folder inside the folder of show `own` is named after, when it is another one; `null`
 * for a folder of seasons, extras or discs, or of the show itself.
 */
function showOfFolder(folder: string, own: string, maxYear: number): string | null {
  const words = foldText(folder).split(' ');
  if (
    seasonOfFolder(folder) !== null ||
    words.some((word) => EXTRA_FOLDER_WORDS.has(word)) ||
    words.some((word) => /^(?:dvd|disc|disk|cd|vol|volume|video|ts)$/.test(word))
  ) {
    return null;
  }
  const name = readShowFolder(folder, maxYear).name;
  return name === '' || nameKey(name) === own ? null : name;
}

/** The season the deepest folder that says one says. */
function seasonOfFolders(folders: readonly string[]): number | null {
  for (let index = folders.length - 1; index >= 0; index--) {
    const season = seasonOfFolder(folders[index] ?? '');
    if (season !== null) {
      return season;
    }
  }
  return null;
}

/**
 * What a file is to its show. The words of the show's name are not taken for what the file is: a
 * `Bonus Season 2` folder holds episodes of the show called `Bonus`.
 */
function roleOf(
  file: NamedFile,
  parsed: ParsedEpisode,
  folders: readonly string[],
  showWords: ReadonlySet<string>,
): Reading['role'] {
  if (file.ext === 'vob') {
    return 'disc';
  }
  const numbered = parsed.numbers.length > 0 || parsed.leading !== null || parsed.aired !== null;
  // `Episode 3` alone numbers an extra as well as an episode: `Deleted Scene 1 Episode 3`; and a
  // season alone does not: `Tin Toy S01 Extras_Behind The Scenes`.
  const surely =
    (parsed.season !== null && parsed.numbers.length > 0) ||
    parsed.leading !== null ||
    parsed.aired !== null;
  const own = (word: string): boolean => !showWords.has(word);
  const words = foldText(baseName(file)).split(' ').filter(own);
  const folderWords = folders.flatMap((folder) => foldText(folder).split(' ')).filter(own);
  if (
    numbered &&
    (words.includes('sample') || folderWords.some((word) => word.startsWith('sample')))
  ) {
    return 'sample';
  }
  // `Starliner Station - S05X - Hidden File 3`: the extras of season 5.
  if (
    folderWords.some((word) => EXTRA_FOLDER_WORDS.has(word)) ||
    SEASON_EXTRAS.test(baseName(file))
  ) {
    return 'extra';
  }
  const folded = words.join(' ');
  const says =
    words.some((word) => EXTRA_WORDS.has(word)) ||
    EXTRA_PHRASES.some((phrase) => folded.includes(phrase));
  return says && !surely ? 'extra' : 'episode';
}

const SEASON_EXTRAS = /(?<![\p{L}\d])s\d{1,2}x(?![\p{L}\d])/iu;

interface Entry {
  season: number | null;
  readonly number: number | null;
  readonly aired: string | null;
  readonly files: ProposedFile[];
  readonly titles: string[];
}

function proposalOf(show: ShowFiles, maxYear: number): ProposedShow {
  const style = settleLeading(
    show.readings.flatMap(({ parsed, folderSeason, role }) =>
      parsed.leading === null || role === 'extra' ? [] : [{ ...parsed.leading, folderSeason }],
    ),
  );
  const called = nameOf(show);
  const entries = new Map<string, Entry>();
  const samples: { reading: Reading; keys: ReturnType<typeof keysOf> }[] = [];
  const extras: number[] = [];
  const add = (
    key: string,
    season: number | null,
    number: number | null,
    aired: string | null,
  ): Entry => {
    const entry = entries.get(key) ?? { season, number, aired, files: [], titles: [] };
    entries.set(key, entry);
    return entry;
  };
  const discs = new Map<string, Reading[]>();
  for (const reading of show.readings) {
    const { parsed, file } = reading;
    if (reading.role === 'extra') {
      extras.push(file.id);
      continue;
    }
    if (reading.role === 'disc') {
      discs.set(file.dir, [...(discs.get(file.dir) ?? []), reading]);
      continue;
    }
    const keys = keysOf(reading, style);
    if (reading.role === 'sample') {
      samples.push({ reading, keys });
      continue;
    }
    for (const { key, season, number } of keys) {
      const entry = add(key, season, number, parsed.aired);
      entry.files.push({ id: file.id, extra: false, part: parsed.part, version: parsed.version });
      // What does not number the episode names it whole, often after its show.
      const placed = number !== null || parsed.aired !== null;
      entry.titles.push(placed ? parsed.title : withoutShow(parsed.title, called.name));
    }
  }
  for (const [dir, readings] of discs) {
    const folders = dir.split('/');
    const named = folders.at(-1)?.toUpperCase() === 'VIDEO_TS' ? folders.at(-2) : folders.at(-1);
    const entry = add(`dvd:${dir}`, readings[0]?.folderSeason ?? null, null, null);
    const sorted = readings.toSorted((a, b) => a.file.name.localeCompare(b.file.name));
    for (const [index, { file }] of sorted.entries()) {
      entry.files.push({ id: file.id, extra: false, part: index + 1, version: '' });
    }
    // `Flatmates DVD 1 (Season 1)`: the disc is called after all its folder says.
    entry.titles.push(parseName(named ?? dir, { maxYear }).title);
  }
  for (const { reading, keys } of samples) {
    const known = keys.map(({ key }) => entries.get(key)).find((entry) => entry !== undefined);
    if (known === undefined) {
      extras.push(reading.file.id);
    } else {
      known.files.push({ id: reading.file.id, extra: true, part: null, version: '' });
    }
  }
  const episodes = Array.from(entries.values(), (entry) => ({
    season: entry.season,
    number: entry.number,
    aired: entry.aired,
    name: titleOf(entry.titles),
    files: partsOf(entry.files),
  })).sort((a, b) => {
    // Those without a season or a number come after the others.
    const order = [
      (a.season ?? 1_000) - (b.season ?? 1_000),
      (a.number ?? 100_000) - (b.number ?? 100_000),
      (a.aired ?? '').localeCompare(b.aired ?? ''),
      a.name.localeCompare(b.name),
    ];
    return order.find((difference) => difference !== 0) ?? 0;
  });
  return { key: show.key, ...called, episodes, extras };
}

/** Of letters and digits: what the words of a name are made of. */
const NOT_WORD = '[^\\p{L}\\p{N}]+';

/**
 * `Inside the Clock` of `Arthur Vance - Inside the Clock`: a title without the name of its show in
 * front, where a dash or a colon sets it apart. Without one, the name may be part of the title:
 * `Bright Lane And Back`, `The Meadow Movie`.
 */
export function withoutShow(title: string, show: string): string {
  const words = show.split(new RegExp(NOT_WORD, 'u')).filter((word) => word !== '');
  if (words.length === 0) {
    return title;
  }
  // The words hold letters and digits only: nothing in them is read as a pattern.
  const prefix = new RegExp(`^${words.join(NOT_WORD)}\\s*[-–—:]+\\s*(?=[\\p{L}\\p{N}])`, 'iu');
  return title.replace(prefix, '');
}

/** The episodes a file is a file of: one per number it has. */
function keysOf(
  reading: Reading,
  style: 'season-episode' | 'episode',
): { key: string; season: number | null; number: number | null }[] {
  const { parsed, folderSeason } = reading;
  if (parsed.leading !== null) {
    const { n, digits } = parsed.leading;
    // `Season II/034-Station Four Does Not Answer`: three digits number the episode among all those of
    // the show, not in the season of its folder.
    const three = digits.length === 3;
    const [season, number] =
      three && style === 'season-episode'
        ? [Math.floor(n / 100), n % 100]
        : [three ? null : folderSeason, n];
    return [{ key: `${season ?? '-'}:${number}`, season, number }];
  }
  if (parsed.numbers.length > 0) {
    const season = parsed.season ?? folderSeason;
    return parsed.numbers.map((number) => ({ key: `${season ?? '-'}:${number}`, season, number }));
  }
  if (parsed.aired !== null) {
    return [{ key: `aired:${parsed.aired}`, season: folderSeason, number: null }];
  }
  // `Season 1/clip a`, `Season 3/clip a`: two episodes.
  const season = parsed.season ?? folderSeason;
  return [{ key: `name:${season ?? '-'}:${nameKey(parsed.title)}`, season, number: null }];
}

/**
 * The files of an episode with their parts, when it has several: a file that says `Part 2` alone
 * is the whole of an episode called so (`The Big One (Part 2)`).
 */
function partsOf(files: readonly ProposedFile[]): ProposedFile[] {
  const parts = new Set(
    files.flatMap((file) => (file.extra || file.part === null ? [] : [file.part])),
  );
  return parts.size > 1 ? [...files] : files.map((file) => ({ ...file, part: null }));
}

/** The title most of the files give; of those given as often, the longest. */
function titleOf(titles: readonly string[]): string {
  const counts = new Map<string, number>();
  for (const title of titles.filter((each) => each !== '')) {
    counts.set(title, (counts.get(title) ?? 0) + 1);
  }
  let best = '';
  for (const [title, count] of counts) {
    const bestCount = counts.get(best) ?? 0;
    if (count > bestCount || (count === bestCount && title.length > best.length)) {
      best = title;
    }
  }
  return best;
}

/**
 * The name its folder gives, else the one most of its files give, else the name of a file. Its
 * year is the one its files give, when none gives another.
 */
function nameOf(show: ShowFiles): Pick<ProposedShow, 'name' | 'year' | 'source'> {
  const fromFiles = titleOf(show.readings.map((reading) => reading.parsed.show));
  const years = show.readings.flatMap((reading) =>
    reading.parsed.showYear === null ? [] : [reading.parsed.showYear],
  );
  const year =
    years.length > 0 && years.every((each) => each === years[0]) ? (years[0] ?? null) : null;
  if (show.name !== '') {
    return { name: show.name, year: show.year ?? year, source: 'folder' };
  }
  if (fromFiles !== '') {
    return { name: fromFiles, year, source: 'file' };
  }
  const first = show.readings[0];
  if (first === undefined) {
    return { name: '?', year: null, source: 'file' };
  }
  const title = first.parsed.title;
  return { name: title === '' ? baseName(first.file) : title, year: null, source: 'file' };
}
