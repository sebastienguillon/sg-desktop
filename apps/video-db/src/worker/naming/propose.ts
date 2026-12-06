import { foldText, nameKey } from '../text/fold';
import type { ParseContext, ParsedName } from './parse-name';
import { firstNameFirst, parseName } from './parse-name';

/** What the proposals are made from: where a file is and what it is called, never its content. */
export interface NamedFile {
  readonly id: number;
  readonly rootId: number;
  /** Its folder below the listed folder, `/`-separated; empty at the top. */
  readonly dir: string;
  /** With its extension. */
  readonly name: string;
  readonly ext: string;
  readonly size: number;
  readonly signature: string | null;
}

export interface ProposedFile {
  readonly id: number;
  /** Not the film itself: a trailer, a sample, an interview, the menus of a DVD. */
  readonly extra: boolean;
  /** 1, 2…: the film is split over several files, and this is one of them. */
  readonly part: number | null;
  /** What tells this copy from the others of the film; may be empty. */
  readonly version: string;
}

export interface ProposedFilm {
  readonly name: string;
  readonly year: number | null;
  /** `First Last`, when the name of a file says who directed. */
  readonly director: string | null;
  /** Whether the name was read from a file or from the folder it is in. */
  readonly source: 'file' | 'folder';
  readonly files: readonly ProposedFile[];
}

/** Below this size, a file much smaller than its neighbours is not a film: a sample, an advert. */
const STUB_SIZE = 100 * 1024 * 1024;
const STUB_SHARE = 0.05;

const EXTRAS_FOLDERS = new Set([
  'extras',
  'featurettes',
  'featurette',
  'sample',
  'samples',
  'bonus',
  'trailers',
  'interviews',
]);
const EXTRA_WORDS = new Set([
  'sample',
  'trailer',
  'trailers',
  'featurette',
  'featurettes',
  'interview',
  'interviews',
  'outtakes',
]);
const EXTRA_PHRASES = ['deleted scenes', 'making of', 'behind the scenes'];

/** `Vance, Martin`; `Keller, Jean Pierre`. */
const PERSON =
  /^\p{Lu}[\p{L}'’-]*(?: [\p{L}'’-]+){0,2}, \p{Lu}[\p{L}.'’-]*(?: [\p{L}.'’-]+){0,2}$/u;
const DVD_TITLE = /^VTS_(\d+)_(\d+)\.VOB$/i;

interface FeatureFile {
  readonly file: NamedFile;
  readonly part: number | null;
}

/** One copy of a film: a file, or the files of a DVD. */
interface Feature {
  readonly files: readonly FeatureFile[];
  parsed: ParsedName;
  readonly source: 'file' | 'folder';
  /** The folder it is in: the extras of that folder are its own. */
  readonly home: string;
}

interface Extra {
  readonly file: NamedFile;
  /** The folder whose film it goes with. */
  readonly anchor: string;
}

interface Film {
  readonly key: string;
  readonly year: number | null;
  readonly features: Feature[];
  readonly extras: NamedFile[];
  /** The film this one was found to be, when two names turned out to be one file. */
  mergedInto: Film | null;
}

/**
 * Groups files into the films they seem to be, from their names and folders alone:
 *
 * - files with the same title and year are copies of one film, wherever they are, and so are files
 *   with the same content;
 * - `cd1` and `cd2` are parts of one copy; `part 1` and `part 2` too when both are there;
 * - what lies in `Featurettes`, `Extras` or `Sample`, what is called a trailer or an interview next
 *   to a film, and what is far too small beside it, goes with that film as an extra;
 * - a folder that holds one film may name it better than the file does (`Harbor.1985…/x.mkv`);
 * - the files of a `VIDEO_TS` folder are one copy, named after the folder above.
 *
 * A folder named after a person (`Vance, Martin`) names no film, and no director either: such
 * folders are kept for actors as well.
 */
export function proposeFilms(files: readonly NamedFile[], maxYear: number): ProposedFilm[] {
  const features: Feature[] = [];
  const extras: Extra[] = [];
  for (const [key, inFolder] of groupBy(files, (file) => folderKey(file.rootId, file.dir))) {
    readFolder(key, inFolder, maxYear, features, extras);
  }
  settleParts(features);
  const films = groupFeatures(features);

  const filmsAt = new Map<string, Set<Film>>();
  for (const film of films) {
    for (const feature of film.features) {
      const there = filmsAt.get(feature.home) ?? new Set<Film>();
      there.add(film);
      filmsAt.set(feature.home, there);
    }
  }
  const proposals: ProposedFilm[] = [];
  for (const extra of extras) {
    const film = filmOf(extra, filmsAt);
    if (film === null) {
      // Nothing to go with: listed by itself, for the user to place.
      proposals.push({
        name: titleOr(parseName(baseName(extra.file), { maxYear }).title, extra.file),
        year: null,
        director: null,
        source: 'file',
        files: [{ id: extra.file.id, extra: false, part: null, version: '' }],
      });
    } else {
      film.extras.push(extra.file);
    }
  }
  proposals.push(...films.map(proposalOf));
  return proposals.sort((a, b) => {
    const byName = a.name.localeCompare(b.name);
    return byName === 0 ? (a.year ?? 0) - (b.year ?? 0) : byName;
  });
}

/** The title read from a name, or the name of the file itself when nothing was. */
function titleOr(title: string, file: Pick<NamedFile, 'name' | 'ext'> | undefined): string {
  return title === '' ? baseName(file ?? { name: '?', ext: '' }) : title;
}

function readFolder(
  key: string,
  inFolder: readonly NamedFile[],
  maxYear: number,
  features: Feature[],
  extras: Extra[],
): void {
  const [first] = inFolder;
  if (first === undefined) {
    return;
  }
  const segments = first.dir === '' ? [] : first.dir.split('/');
  const context = (folders: readonly string[]): ParseContext => ({
    maxYear,
    people: folders.flatMap(peopleOf),
  });

  const extrasAt = segments.findIndex(isExtrasFolder);
  if (extrasAt >= 0) {
    const anchor = folderKey(first.rootId, segments.slice(0, extrasAt).join('/'));
    extras.push(...inFolder.map((file) => ({ file, anchor })));
    return;
  }

  const folder = segments.at(-1);
  const above = segments.slice(0, -1);
  if (folder?.toUpperCase() === 'VIDEO_TS') {
    const home = folderKey(first.rootId, above.join('/'));
    const { title, others } = dvdTitle(inFolder);
    features.push({
      files: title.map((file, index) => ({ file, part: title.length > 1 ? index + 1 : null })),
      parsed: {
        ...parseName(above.at(-1) ?? folder, context(above.slice(0, -1))),
        part: null,
        version: 'DVD',
      },
      source: 'folder',
      home,
    });
    extras.push(...others.map((file) => ({ file, anchor: home })));
    return;
  }

  // At the top of a listed folder nothing is an extra: there is no film folder to be the extra of.
  const largest = Math.max(...inFolder.map((file) => file.size));
  const isStub = (file: NamedFile): boolean =>
    folder !== undefined && file.size < STUB_SIZE && file.size < largest * STUB_SHARE;
  const read = inFolder
    .filter((file) => !isStub(file))
    .map((file) => ({ file, parsed: parseName(baseName(file), context(segments)) }));
  const plain = read.filter((entry) => !saysExtra(entry.file));
  const oneFilm =
    folder !== undefined && plain.length > 0 && sameFilm(plain.map((entry) => entry.parsed));
  extras.push(
    ...inFolder.filter(isStub).map((file) => ({ file, anchor: key })),
    ...(oneFilm ? read.filter((entry) => saysExtra(entry.file)) : []).map(({ file }) => ({
      file,
      anchor: key,
    })),
  );

  const named = oneFilm && peopleOf(folder).length === 0 ? parseName(folder, context(above)) : null;
  for (const { file, parsed } of oneFilm ? plain : read) {
    const better = named === null ? null : withFolder(parsed, named);
    features.push({
      files: [{ file, part: null }],
      parsed: better ?? parsed,
      source: better === null ? 'file' : 'folder',
      home: key,
    });
  }
}

/**
 * What a film is called when its folder holds it alone: the folder says so when the file gives no
 * year (`Harbor.1985.1080p…/group-harbor.mkv`) or says more than the title
 * (`Night Ring (1999)/Night.Ring.10th.Anniversary.Edition.1999…`). `null`: the file knows best.
 */
function withFolder(file: ParsedName, folder: ParsedName): ParsedName | null {
  if (folder.title === '') {
    return null;
  }
  const fileKey = nameKey(file.stem);
  const key = nameKey(folder.stem);
  const undated = file.year === null && folder.year !== null;
  const longer = file.year !== null && file.year === folder.year && fileKey.startsWith(key);
  if (file.title !== '' && !undated && !(longer && fileKey !== key)) {
    return null;
  }
  return {
    title: folder.title,
    stem: folder.stem,
    year: folder.year,
    director: file.director ?? folder.director,
    part: file.part,
    version: file.version === '' ? folder.version : file.version,
  };
}

/** The files of the longest title of a DVD, in order, and its other files: menus, bonuses. */
function dvdTitle(files: readonly NamedFile[]): { title: NamedFile[]; others: NamedFile[] } {
  const sets = groupBy(
    files.filter((file) => Number(DVD_TITLE.exec(file.name)?.[2] ?? 0) > 0),
    (file) => DVD_TITLE.exec(file.name)?.[1] ?? '',
  );
  const sizeOf = (set: readonly NamedFile[]): number =>
    set.reduce((sum, file) => sum + file.size, 0);
  let title: NamedFile[] = [];
  for (const set of sets.values()) {
    if (sizeOf(set) > sizeOf(title)) {
      title = set;
    }
  }
  if (title.length === 0) {
    title = Array.from(files);
  }
  title.sort((a, b) => a.name.localeCompare(b.name, 'en', { numeric: true }));
  return { title, others: files.filter((file) => !title.includes(file)) };
}

/**
 * `part 1` and `part 2` side by side are the parts of one film; `part 2` alone is a sequel and
 * stays in the title. `cd2` is always a part.
 */
function settleParts(features: readonly Feature[]): void {
  const unsure = features.filter((feature) => feature.parsed.part?.sure === false);
  const sets = groupBy(
    unsure,
    ({ home, parsed }) => `${home}\n${nameKey(parsed.stem)}\n${parsed.year ?? ''}`,
  );
  for (const set of sets.values()) {
    const numbers = set.map((feature) => feature.parsed.part?.n ?? 0).sort((a, b) => a - b);
    const complete = set.length > 1 && numbers.every((n, index) => n === index + 1);
    for (const feature of set) {
      feature.parsed = complete
        ? { ...feature.parsed, title: feature.parsed.stem }
        : { ...feature.parsed, part: null, stem: feature.parsed.title };
    }
  }
}

/** Features with one name and year are one film; so are features that are the same file. */
function groupFeatures(features: readonly Feature[]): Film[] {
  const films: Film[] = [];
  const byKey = new Map<string, Film[]>();
  const add = (key: string, year: number | null, feature: Feature): void => {
    const named = byKey.get(key) ?? [];
    let film = key === '' ? undefined : named.find((candidate) => candidate.year === year);
    if (film === undefined) {
      film = { key, year, features: [], extras: [], mergedInto: null };
      named.push(film);
      byKey.set(key, named);
      films.push(film);
    }
    film.features.push(feature);
  };
  const dated = features.filter((feature) => feature.parsed.year !== null);
  for (const feature of dated) {
    add(nameKey(feature.parsed.title), feature.parsed.year, feature);
  }
  // A name without a year is the film of that name when there is only one.
  for (const feature of features.filter((each) => each.parsed.year === null)) {
    const key = nameKey(feature.parsed.title);
    const named = (byKey.get(key) ?? []).filter((film) => film.year !== null);
    add(key, named.length === 1 ? (named[0]?.year ?? null) : null, feature);
  }

  const byContent = new Map<string, Film>();
  for (const film of films) {
    for (const { file } of film.features.flatMap((feature) => feature.files)) {
      if (file.signature === null) {
        continue;
      }
      const content = `${file.size}:${file.signature}`;
      const other = actual(byContent.get(content) ?? film);
      const current = actual(film);
      if (other !== current) {
        // The one with a year, else the first, keeps the name.
        const [kept, gone] =
          other.year === null && current.year !== null ? [current, other] : [other, current];
        kept.features.push(...gone.features);
        gone.features.length = 0;
        gone.mergedInto = kept;
      }
      byContent.set(content, actual(film));
    }
  }
  return films.filter((film) => film.mergedInto === null);
}

function actual(film: Film): Film {
  let current = film;
  while (current.mergedInto !== null) {
    current = current.mergedInto;
  }
  return current;
}

/** The film an extra goes with: the one of its folder, or the one it is named after. */
function filmOf(extra: Extra, filmsAt: ReadonlyMap<string, ReadonlySet<Film>>): Film | null {
  let films = Array.from(filmsAt.get(extra.anchor) ?? [], actual);
  if (films.length === 0) {
    // No film in the folder itself: the one film below it, if there is one.
    const below = new Set<Film>();
    for (const [home, there] of filmsAt) {
      if (home.startsWith(`${extra.anchor}/`)) {
        there.forEach((film) => below.add(actual(film)));
      }
    }
    films = Array.from(below);
  }
  films = Array.from(new Set(films));
  if (films.length <= 1) {
    return films[0] ?? null;
  }
  const key = nameKey(baseName(extra.file));
  const named = films
    .filter((film) => film.key !== '' && key.startsWith(film.key))
    .sort((a, b) => b.key.length - a.key.length);
  return named[0] ?? null;
}

function proposalOf(film: Film): ProposedFilm {
  const best = film.features.reduce((a, b) => (rank(b) > rank(a) ? b : a));
  const director = film.features.find((feature) => feature.parsed.director !== null);
  return {
    name: titleOr(best.parsed.title, best.files[0]?.file),
    year: film.year,
    director: director?.parsed.director ?? null,
    source: best.source,
    files: [
      ...film.features.flatMap((feature) =>
        feature.files.map(({ file, part }) => ({
          id: file.id,
          extra: false,
          part: part ?? (feature.parsed.part === null ? null : feature.parsed.part.n),
          // A disc image is told from the other copies by being one.
          version:
            feature.parsed.version === '' && file.ext === 'iso' ? 'ISO' : feature.parsed.version,
        })),
      ),
      ...film.extras.map((file) => ({ id: file.id, extra: true, part: null, version: '' })),
    ],
  };
}

/** How well a feature names its film: with a year, with its accents and apostrophes, at length. */
function rank(feature: Feature): number {
  const { title, year } = feature.parsed;
  const marks = title.replaceAll(/[\p{ASCII}]/gu, '').length + (title.match(/['’]/g)?.length ?? 0);
  return (year === null ? 0 : 1_000_000) + marks * 1_000 + title.length;
}

function sameFilm(parsed: readonly ParsedName[]): boolean {
  const keys = new Set(parsed.map((each) => nameKey(each.stem)));
  const years = new Set(parsed.map((each) => each.year).filter((year) => year !== null));
  return keys.size === 1 && !keys.has('') && years.size <= 1;
}

function saysExtra(file: NamedFile): boolean {
  const folded = foldText(baseName(file));
  return (
    folded.split(' ').some((word) => EXTRA_WORDS.has(word)) ||
    EXTRA_PHRASES.some((phrase) => folded.includes(phrase))
  );
}

function isExtrasFolder(segment: string): boolean {
  return foldText(segment)
    .split(' ')
    .some((word) => EXTRAS_FOLDERS.has(word));
}

/** The people a folder is named after, as `First Last`; none for any other folder. */
export function peopleOf(segment: string | undefined): string[] {
  const names = (segment ?? '').split(/\s+-\s+/);
  return names.every((name) => PERSON.test(name)) ? names.map(firstNameFirst) : [];
}

/** The name of a file without its extension. */
export function baseName(file: Pick<NamedFile, 'name' | 'ext'>): string {
  return file.ext === '' ? file.name : file.name.slice(0, -(file.ext.length + 1));
}

function folderKey(rootId: number, dir: string): string {
  return `${rootId}:${dir}`;
}

function groupBy<T>(items: readonly T[], keyOf: (item: T) => string): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const key = keyOf(item);
    const group = groups.get(key);
    if (group === undefined) {
      groups.set(key, [item]);
    } else {
      group.push(item);
    }
  }
  return groups;
}
