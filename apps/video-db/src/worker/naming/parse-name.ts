import { foldText } from '../text/fold';

export interface PartMarker {
  readonly n: number;
  /**
   * `cd2` and `2of2` always number a part. `part 2` or a closing `2` may as well be a sequel: they
   * number a part only when the other parts are next to the file.
   */
  readonly sure: boolean;
}

/** What the name of a file, or of its folder, says of a film. */
export interface ParsedName {
  /** The title as written, without what is not part of it; empty when nothing is left. */
  readonly title: string;
  readonly year: number | null;
  /** `First Last`, when the name says who directed. */
  readonly director: string | null;
  readonly part: PartMarker | null;
  /** The title without its part marker: what the parts of one film share. */
  readonly stem: string;
  /** What tells this copy from another one of the film: `Final Cut 1080p BluRay`; may be empty. */
  readonly version: string;
}

export interface ParseContext {
  /** A later year is not one: the `2049` of `Glass City 2049`. */
  readonly maxYear: number;
  /**
   * People whose folders the file is in, as `First Last`: a part of the title that is such a name
   * alone is dropped (`Klaus Richter - Winter Crossing`).
   */
  readonly people?: readonly string[];
}

const YEAR = /(?<![\p{L}\p{N}])((?:19|20)\d{2})(?![\p{L}\p{N}])/gu;
const BRACKETS = /[[({]([^[\](){}]*)[\])}]/g;

/** `[Vance, Martin - 1988] Morning Fog`, `[example.net] Le Voyageur`. */
const LEADING_BRACKET = /^\[([^\]]*)\]\s*(?:-\s*)?(\S.*)$/;
const WHO_AND_YEAR = /^(.+?)\s*[-,]\s*((?:19|20)\d{2})$/;
/** `1984 - Red Valley`. */
const LEADING_YEAR = /^((?:19|20)\d{2})\s+-\s+(\S.*)$/;
/** `… - 1964 - Henri Delacroix`: what follows the year. */
const DIRECTOR_TAIL = /^\s*-\s+(\S.*?)\s*$/;
const NAME_WORD = /^\p{Lu}[\p{L}'’.-]*$/u;
const NAME_PARTICLES = new Set(['de', 'du', 'del', 'di', 'van', 'von', 'le', 'la']);

const DISC = /(?<![\p{L}\p{N}])(?:cd|disc|disk)\s?(\d{1,2})(?![\p{L}\p{N}])/iu;
const N_OF_M = /(?<![\p{L}\p{N}])(\d)\s?of\s?\d(?![\p{L}\p{N}])/iu;
const PART = /(?<![\p{L}\p{N}])part\s+(\d|one|two|three|four|iv|i{1,3})(?![\p{L}\p{N}])/iu;
const CLOSING_NUMBER = /^(.*\p{L}.*?)\s+([1-9])$/u;
const PART_NUMBERS: ReadonlyMap<string, number> = new Map([
  ['one', 1],
  ['two', 2],
  ['three', 3],
  ['four', 4],
  ['i', 1],
  ['ii', 2],
  ['iii', 3],
  ['iv', 4],
]);

const RESOLUTION = /^(?:\d{3,4}[pi]|\d{3,4}x(\d{3,4}))$/;

/** Words that only release names hold, and how the copy is called after them. */
const SOURCES: ReadonlyMap<string, string> = new Map([
  ['bluray', 'BluRay'],
  ['blu-ray', 'BluRay'],
  ['bdrip', 'BluRay'],
  ['brrip', 'BluRay'],
  ['brip', 'BluRay'],
  ['bdremux', 'BluRay'],
  ['remux', 'BluRay'],
  ['webrip', 'WEB'],
  ['web-dl', 'WEB'],
  ['webdl', 'WEB'],
  ['hdtv', 'HDTV'],
  ['pdtv', 'TV'],
  ['sdtv', 'TV'],
  ['dsr', 'TV'],
  ['dsrip', 'TV'],
  ['tvrip', 'TV'],
  ['dvdrip', 'DVD'],
  ['dvdscr', 'DVD'],
  ['dvdr', 'DVD'],
  ['dvrrip', 'DVD'],
  ['hdrip', 'HDRip'],
  ['vhsrip', 'VHS'],
]);

/** Words that titles hold too (`Spider's Web`): about the copy only after the year. */
const SOURCES_AFTER_YEAR: ReadonlyMap<string, string> = new Map([
  ['web', 'WEB'],
  ['dvd', 'DVD'],
  ['vhs', 'VHS'],
  ['bd', 'BluRay'],
]);

const TECHNICAL = new Set([
  'x264',
  'x265',
  'h264',
  'h265',
  'hevc',
  'xvid',
  'divx',
  'avc',
  '10bit',
  '8bit',
  'aac',
  'ac3',
  'eac3',
  'dts',
  'truehd',
  'atmos',
  '6ch',
  '2ch',
  'multisub',
  'multisubs',
  'rerip',
  'repack',
  // Widescreen.
  'ws',
  'uhd',
  'hdr',
]);
const TECHNICAL_PATTERN = /^(?:dd|ddp|aac|ac3|dts)\d(?:\.\d)?$/;

/** About the copy when written in capitals: `FRENCH`, but `The French Harbor`. */
const LANGUAGES = new Set([
  'FRENCH',
  'TRUEFRENCH',
  'SUBFRENCH',
  'VOSTFR',
  'MULTI',
  'GERMAN',
  'ITALIAN',
  'SPANISH',
  'SWESUB',
  'DUBBED',
  'SUBBED',
  'VOST',
  'VF',
  'VO',
  'FR',
  'ENG',
  'ITA',
  'GER',
  'SPA',
  // Not languages, but as much about the copy, and only in capitals: `A Proper Job`.
  'PROPER',
  'INTERNAL',
]);
const LANGUAGE_CODES = new Set([
  'en',
  'eng',
  'fr',
  'fre',
  'fra',
  'it',
  'ita',
  'de',
  'ger',
  'es',
  'spa',
  'nl',
  'pt',
  'por',
  'ru',
  'rus',
  'jpn',
]);
const LANGUAGE_PAIR = /^[a-z]{2,3}(?:-[a-z]{2,3})+$/;

const EDITIONS: ReadonlyMap<string, string> = new Map([
  ['uncut', 'Uncut'],
  ['unrated', 'Unrated'],
  ['uncensored', 'Uncensored'],
  ['extended', 'Extended'],
  ['remastered', 'Remastered'],
  ['criterion', 'Criterion'],
  ['theatrical', 'Theatrical'],
]);
const EDITION_PAIRS: ReadonlyMap<string, string> = new Map([
  ['directors cut', "Director's Cut"],
  ['final cut', 'Final Cut'],
]);

/** A cut that leaves only one of these leaves no title: `The Final Cut` is one. */
const ARTICLES = new Set(['the', 'a', 'an', 'le', 'la', 'les', 'l', 'un', 'une']);

interface Token {
  readonly raw: string;
  /** Lower case, without the punctuation around it or its apostrophes. */
  readonly word: string;
  readonly index: number;
}

function tokensOf(text: string): Token[] {
  return Array.from(text.matchAll(/\S+/g), (match) => ({
    raw: match[0],
    word: match[0]
      .toLowerCase()
      .replaceAll(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '')
      .replaceAll(/['’]/g, ''),
    index: match.index,
  }));
}

/** What `token` says of the copy, if it is a word of release names; `null` for a word of titles. */
function tagOf(token: Token, afterYear: boolean, capitalsCount: boolean): string | null {
  const { word } = token;
  // `x264-GROUP` is about the copy as `x264` is.
  const first = SOURCES.has(word) ? word : (word.split('-')[0] ?? word);
  const resolution = RESOLUTION.exec(first);
  if (resolution !== null) {
    return resolution[1] === undefined ? first : `${resolution[1]}p`;
  }
  const source = SOURCES.get(first) ?? (afterYear ? SOURCES_AFTER_YEAR.get(first) : undefined);
  if (source !== undefined) {
    return source;
  }
  if (TECHNICAL.has(first) || TECHNICAL_PATTERN.test(first)) {
    return first === 'hdr' ? 'HDR' : '';
  }
  if (LANGUAGE_PAIR.test(word) && word.split('-').every((code) => LANGUAGE_CODES.has(code))) {
    return '';
  }
  const capitals = token.raw.replaceAll(/[^\p{L}]+/gu, '');
  return capitalsCount && LANGUAGES.has(capitals) ? '' : null;
}

/** The edition that the tokens name from `index` on, and how many of them say so. */
function editionAt(tokens: readonly Token[], index: number): { label: string; words: number } {
  const word = tokens[index]?.word ?? '';
  const pair = EDITION_PAIRS.get(`${word} ${tokens[index + 1]?.word ?? ''}`);
  if (pair !== undefined) {
    return { label: pair, words: 2 };
  }
  const single = EDITIONS.get(word);
  if (single === undefined) {
    return { label: '', words: 0 };
  }
  // `Extended Cut` is `Extended`.
  return { label: single, words: tokens[index + 1]?.word === 'cut' ? 2 : 1 };
}

/**
 * Words apart: `_` and the dots of release names become spaces, `Dr. Moreau` and `5.1` keep
 * their dot, and brackets stand off the words they touch.
 */
function spaced(text: string): string {
  return (
    text
      .replaceAll('_', ' ')
      // `20181080p`: a year and a resolution written as one.
      .replaceAll(/((?:19|20)\d{2})(\d{3,4}[pi])(?![\p{L}\p{N}])/gu, '$1 $2')
      .replaceAll(/(?<![\p{L}\p{N}])h\.?(26[45])(?!\d)/giu, 'h$1')
      // Initials keep their dots: `N.Y. Midnight`.
      .replaceAll(/(?<![\p{L}\p{N}])(?:\p{L}\.){2,}/gu, (initials) =>
        initials.replaceAll('.', '\0'),
      )
      .replaceAll(/(?<!\d)(\d)\.(\d)(?!\d)/g, '$1\0$2')
      .replaceAll(/\.(?=\S)/g, ' ')
      .replaceAll('\0', '.')
      .replaceAll(/(\S)([[({])/g, '$1 $2')
      .replaceAll(/([\])}])(\S)/g, '$1 $2')
      .trim()
  );
}

function validYear(text: string | undefined, maxYear: number): number | null {
  const year = Number(text);
  return Number.isInteger(year) && year >= 1900 && year <= maxYear ? year : null;
}

/** `Vance, Martin` as `Martin Vance`. */
export function firstNameFirst(name: string): string {
  const [last, first, ...more] = name.split(',').map((part) => part.trim());
  return last !== undefined && first !== undefined && more.length === 0 && first !== ''
    ? `${first} ${last}`
    : name.trim();
}

/** Where `head` stops being a title: at its first bracket, release word or edition. */
function titleEnd(head: string, capitalsCount: boolean): number {
  const keeps = (end: number): boolean =>
    tokensOf(head.slice(0, end)).some((token) => token.word !== '' && !ARTICLES.has(token.word));
  const bracket = head.search(/[[({]/);
  let end = bracket > 0 && keeps(bracket) ? bracket : head.length;
  const tokens = tokensOf(head.slice(0, end));
  for (const [index, token] of tokens.entries()) {
    const cuts = tagOf(token, false, capitalsCount) !== null || editionAt(tokens, index).words > 0;
    if (index > 0 && cuts && keeps(token.index)) {
      end = token.index;
      break;
    }
  }
  return end;
}

/** `Final Cut 1080p BluRay`: what the text around a title says of the copy. */
function versionOf(rest: string, capitalsCount: boolean): string {
  const tokens = tokensOf(rest);
  const editions: string[] = [];
  let resolution = '';
  let source = '';
  let hdr = '';
  for (let index = 0; index < tokens.length; index++) {
    const token = tokens[index];
    if (token === undefined) {
      continue;
    }
    const edition = editionAt(tokens, index);
    if (edition.words > 0) {
      if (!editions.includes(edition.label)) {
        editions.push(edition.label);
      }
      index += edition.words - 1;
      continue;
    }
    const tag = tagOf(token, true, capitalsCount);
    if (tag === 'HDR') {
      hdr = tag;
    } else if (tag !== null && /^\d/.test(tag)) {
      resolution ||= tag;
    } else if (tag !== null && tag !== '') {
      source ||= tag;
    }
  }
  if (/(?<![\p{L}\p{N}])dc(?![\p{L}\p{N}])/iu.test(rest) && !editions.includes("Director's Cut")) {
    editions.push("Director's Cut");
  }
  const subtitles = /(?<![\p{L}\p{N}])([a-z]{2,3})[ -]?subs?(?![\p{L}\p{N}])/iu.exec(rest)?.[1];
  const subs =
    subtitles !== undefined && LANGUAGE_CODES.has(subtitles.toLowerCase())
      ? `${subtitles.toUpperCase()} subs`
      : '';
  return [...editions, resolution, source, hdr, subs].filter((part) => part !== '').join(' ');
}

/** Drops the parts of `title` that only name one of `people`: `Klaus Richter - Winter Crossing`. */
function withoutPeople(title: string, people: ReadonlySet<string>): string {
  if (people.size === 0) {
    return title;
  }
  // Parts and what separates them, in turn.
  const pieces = title.split(/(\s+-\s+|,\s+)/);
  const kept: string[] = [];
  let dropped = false;
  for (let index = 0; index < pieces.length; index += 2) {
    const part = pieces[index] ?? '';
    const folded = foldText(part);
    const names =
      people.has(folded) ||
      (index > 0 && Array.from(people).some((person) => folded.startsWith(`${person} `)));
    if (names) {
      dropped = true;
      continue;
    }
    if (kept.length > 0) {
      kept.push(pieces[index - 1] ?? ' - ');
    }
    kept.push(part);
  }
  return dropped && kept.some((part) => /[\p{L}\p{N}]/u.test(part)) ? kept.join('') : title;
}

function capitalized(text: string): string {
  return text.replaceAll(
    /(?<![\p{L}\p{N}'’])\p{L}[\p{L}'’]*/gu,
    (word) => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase(),
  );
}

/** A title as it is shown: trimmed of separators, its elisions back, in mixed case. */
function tidy(text: string, people: ReadonlySet<string>): string {
  const edges = /^[\s\-–,.;:_~+]+|[\s\-–,;:_~+]+$/gu;
  let title = text
    .replaceAll(/\(\s*\)|\[\s*\]|\{\s*\}/g, ' ')
    .replaceAll(/\s+/g, ' ')
    .replaceAll(edges, '');
  title = withoutPeople(title, people).replaceAll(edges, '');
  // `L Oiseau`, `Fleurs d hiver`: release names drop the apostrophe.
  title = title.replaceAll(/(?<![\p{L}\p{N}'’])([ldLD]) (?=[aeiouyhéèêàâîôûAEIOUYHÉÈÊ])/gu, "$1'");
  const letters = title.replaceAll(/[^\p{L}]+/gu, '');
  const shouting = letters === letters.toUpperCase() && title.includes(' ') && title.length > 8;
  return letters !== '' && (letters === letters.toLowerCase() || shouting)
    ? capitalized(title)
    : title;
}

/**
 * Reads a film out of the name of a file (without its extension) or of a folder. The styles it
 * knows:
 *
 * - `[Vance, Martin - 1988] Morning Fog`: who directed, the year, the title;
 * - `1984 - Red Valley`, `Cold Harbor - 1996`, `Les Nuits d'argent - 1964 - Henri Delacroix`;
 * - `Shadow Bridge (1999)`, `Night Signals [1983]`, `Broadcast {1976}`, `Linden 2007`, `Red Moon, 1996`;
 * - release names: `Glass.City.1986.Final.Cut.1080p.BluRay.x265-GROUP`;
 * - parts: `cd1`, `1of2`, `part 2`.
 *
 * It guesses: what it returns is proposed to the user, never taken for known.
 */
export function parseName(raw: string, context: ParseContext): ParsedName {
  const people = new Set((context.people ?? []).map(foldText));
  let text = raw.normalize('NFC').trim();
  let year: number | null = null;
  let director: string | null = null;

  const bracket = LEADING_BRACKET.exec(text);
  if (bracket !== null) {
    const [, inside = '', rest = ''] = bracket;
    const who = WHO_AND_YEAR.exec(inside.trim());
    const known = validYear(who?.[2], context.maxYear);
    if (who !== null && known !== null) {
      director = firstNameFirst(who[1] ?? '');
      year = known;
      text = rest;
    } else if (inside.includes('.')) {
      // The site the file came from.
      text = rest;
    }
  }
  text = spaced(text).replace(/^0\d\s+(?=\p{L})/u, '');
  const letters = text.replaceAll(/[^\p{L}]+/gu, '');
  const capitalsCount = letters !== letters.toUpperCase();

  let head = text;
  let tail = '';
  const leading = year === null ? LEADING_YEAR.exec(text) : null;
  const leadingYear = validYear(leading?.[1], context.maxYear);
  if (leading !== null && leadingYear !== null) {
    year = leadingYear;
    head = leading[2] ?? '';
  } else if (year === null) {
    const split = splitAtYear(text, context.maxYear, capitalsCount);
    if (split !== null) {
      ({ year, head, tail } = split);
      director = split.director;
    }
  }

  const end = titleEnd(head, capitalsCount);
  tail = `${head.slice(end)} ${tail}`;
  head = head.slice(0, end);

  let part: PartMarker | null = null;
  let stem = head;
  const disc = DISC.exec(head) ?? N_OF_M.exec(head);
  const discAfter = DISC.exec(tail) ?? N_OF_M.exec(tail);
  const numbered = PART.exec(head);
  const numberedAfter = PART.exec(tail);
  if (disc !== null) {
    part = { n: Number(disc[1]), sure: true };
    head = `${head.slice(0, disc.index)} ${head.slice(disc.index + disc[0].length)}`;
    stem = head;
  } else if (discAfter !== null) {
    part = { n: Number(discAfter[1]), sure: true };
  } else if (numbered !== null) {
    part = { n: partNumber(numbered[1]), sure: false };
    stem = head.slice(0, numbered.index);
  } else if (numberedAfter !== null) {
    part = { n: partNumber(numberedAfter[1]), sure: false };
  } else {
    const closing = year === null ? null : CLOSING_NUMBER.exec(tidy(head, people));
    if (closing !== null) {
      part = { n: Number(closing[2]), sure: false };
      stem = closing[1] ?? head;
    }
  }

  const title = tidy(head, people);
  const shared = tidy(stem, people);
  return {
    title,
    year,
    director,
    part,
    stem: shared === '' ? title : shared,
    version: versionOf(tail, capitalsCount),
  };
}

function partNumber(text: string | undefined): number {
  const lower = (text ?? '').toLowerCase();
  return PART_NUMBERS.get(lower) ?? Number(lower);
}

interface YearSplit {
  readonly year: number;
  readonly head: string;
  readonly tail: string;
  readonly director: string | null;
}

/** The year of `text` and what stands before and after it, when it holds a year. */
function splitAtYear(text: string, maxYear: number, capitalsCount: boolean): YearSplit | null {
  // A year in brackets, alone in them, is the year: `2019 Beyond the Harbor Wall (1983)`.
  for (const group of text.matchAll(BRACKETS)) {
    const years = Array.from((group[1] ?? '').matchAll(YEAR), (match) =>
      validYear(match[1], maxYear),
    ).filter((year) => year !== null);
    const [year] = years;
    if (year !== undefined && years.length === 1) {
      const first = text.search(/[[({]/);
      if (first > 0) {
        return { year, head: text.slice(0, first), tail: text.slice(first), director: null };
      }
      // The name starts with a bracket: the title is what is around the year.
      const head = `${text.slice(0, group.index)} ${text.slice(group.index + group[0].length)}`;
      return { year, head, tail: '', director: null };
    }
  }
  // Else the last year written before the release words, unless the name starts with it:
  // `Star Race 2000 1975`, `2001 A Distant Voyage`.
  const release = tokensOf(text).find(
    (token, index) => index > 0 && tagOf(token, false, capitalsCount) !== null,
  );
  const limit = release?.index ?? text.length;
  let found: { year: number; index: number } | null = null;
  for (const match of text.matchAll(YEAR)) {
    const year = validYear(match[1], maxYear);
    if (year !== null && match.index > 0 && match.index < limit) {
      found = { year, index: match.index };
    }
  }
  if (found === null) {
    return null;
  }
  const head = text.slice(0, found.index);
  const tail = text.slice(found.index + 4);
  // A name after the year is who directed only in `Title - 1964 - Henri Delacroix`.
  const director = /\s-\s*$/.test(head) ? directorIn(tail, capitalsCount) : null;
  return { year: found.year, head, tail, director };
}

/** `[GROUP]`, `[0F4C2D91]`, `[720p x265]`: what a bracket holds that only names a release. */
function releaseBracket(inside: string, last: boolean, capitalsCount: boolean): boolean {
  const tokens = tokensOf(inside);
  if (tokens.length === 0) {
    return true;
  }
  const tagged = tokens.some(
    (token, index) =>
      tagOf(token, true, capitalsCount) !== null || editionAt(tokens, index).words > 0,
  );
  // One word closing the name, `[group]`, is where the file came from.
  return tagged || (last && tokens.length === 1);
}

/**
 * Reads what follows the number in the name of an episode: its title, then what is about the copy.
 * `- Pilot`, `.Night.Shift.720p.WEB-DL.DD5.1.H.264-TEAM[group]`, `.720p.WEB.x264-SRC`: the
 * title is empty when the name goes straight on to the copy. Brackets that only name the release go;
 * others are part of the title: `Long Night (Part 1, Owen)`.
 */
export function readEpisodeTail(raw: string): { title: string; version: string } {
  const text = spaced(raw.normalize('NFC'));
  const letters = text.replaceAll(/[^\p{L}]+/gu, '');
  const capitalsCount = letters !== letters.toUpperCase();
  let kept = '';
  let dropped = '';
  let at = 0;
  for (const group of text.matchAll(BRACKETS)) {
    const last = text.slice(group.index + group[0].length).trim() === '';
    if (releaseBracket(group[1] ?? '', last, capitalsCount)) {
      kept += text.slice(at, group.index);
      dropped += ` ${group[1] ?? ''}`;
      at = group.index + group[0].length;
    }
  }
  kept += text.slice(at);
  const tokens = tokensOf(kept);
  let end = kept.length;
  for (const [index, token] of tokens.entries()) {
    if (tagOf(token, false, capitalsCount) !== null || editionAt(tokens, index).words > 0) {
      end = token.index;
      break;
    }
  }
  return {
    title: tidy(kept.slice(0, end), new Set()),
    version: versionOf(`${kept.slice(end)} ${dropped}`, capitalsCount),
  };
}

/** `Henri Delacroix` out of ` - Henri Delacroix`: two to four words written as a name is. */
function directorIn(tail: string, capitalsCount: boolean): string | null {
  const candidate = DIRECTOR_TAIL.exec(tail)?.[1];
  if (candidate === undefined) {
    return null;
  }
  const tokens = tokensOf(candidate);
  const named = tokens.every(
    (token, index) =>
      (NAME_WORD.test(token.raw) || NAME_PARTICLES.has(token.raw)) &&
      tagOf(token, true, capitalsCount) === null &&
      editionAt(tokens, index).words === 0,
  );
  return named && tokens.length >= 2 && tokens.length <= 4 ? candidate : null;
}
