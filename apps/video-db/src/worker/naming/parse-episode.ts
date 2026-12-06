import { parseName, readEpisodeTail } from './parse-name';

/** What the name of a file says of the episode it is. */
export interface ParsedEpisode {
  /** The show the name gives before its number, as written; empty when it gives none. */
  readonly show: string;
  readonly showYear: number | null;
  /** 0 for specials; `null` when the name gives none: its folder may. */
  readonly season: number | null;
  /**
   * Its number in its season, or among all the episodes of its show when it has no season; two or
   * more for a file that holds several episodes. Empty when the name numbers it not.
   */
  readonly numbers: readonly number[];
  /**
   * A number the name starts with, or holds between dashes: `101` may be season 1 episode 1, or
   * episode 101, which the other files of its show tell (see `settleLeading`). `digits` as written:
   * `051` is no season.
   */
  readonly leading: { readonly n: number; readonly digits: string } | null;
  /** `101a`, `101b`: a story of an episode that holds several, as part 1 or 2 of it. */
  readonly part: number | null;
  /** `2014-05-08`: the day it was shown, for the shows that are numbered by day. */
  readonly aired: string | null;
  /** The title of the episode; empty when the name gives none. */
  readonly title: string;
  /** What tells this copy from another one: `720p WEB`; may be empty. */
  readonly version: string;
}

/** Where the name of an episode is numbered, and what that says. */
interface Mark {
  readonly index: number;
  readonly length: number;
  readonly season: number | null;
  readonly numbers: readonly number[];
  readonly leading?: { readonly n: number; readonly digits: string };
  readonly part?: number;
  readonly aired?: string;
}

/** Sites that release names carry: `www.example.com - `, `[ www.tracker.example ] - `, `[feed.example]`. */
const SITE =
  /(?:\[\s*)?(?:www\.)?[\p{L}\d-]+\.(?:com|net|org|info|cd|re|mx)(?![\p{L}\d])(?:\s*\])?(?:\s*-\s+)?/giu;
/** `[Team-Alpha]_Sky_Voyager…`: who made the release, before the name. */
const LEADING_GROUP = /^\[[^\]]*\][\s._-]*(?=\S)/u;

const SEASON_EPISODE =
  /(?<![\p{L}\d])s(\d{1,2})[ ._-]?[ex](\d{1,3})((?:[ ._]?-?[ ._]?e\d{1,3})*)(?:-(\d{2,3})(?!\d))?(?!\d)/iu;
const CROSS = /(?<![\p{L}\d])\[?(\d{1,2})x(\d{1,3})(?:[-x](\d{2,3}))?\]?(?![\p{L}\d])/iu;
const WORDS =
  /(?<![\p{L}])(?:season|series|saison|staffel)[ ._-]*(\d{1,2})[ ._-]*(?:episode|ep|e)[ ._-]*(\d{1,3})(?!\d)/iu;
/** `1.01`, `[1.01]`: season and episode. Two digits after the dot: `5.1` is sound. */
const DOTTED = /(?<![\p{L}\d.])\[?(\d{1,2})\.(\d{2})\]?(?![\d.])/u;
const AIRED = /(?<!\d)((?:19|20)\d{2})[.\- ](\d{2})[.\- ](\d{2})(?!\d)/u;
/**
 * `051 - NH - Harbor Alarm`, `01 - Pilot`, `01 The Cry of a Distant Bell`, `034-The Quiet Clock`,
 * `101a Red Tide`, `01`; not `3 Finding Moss`.
 */
const LEADING =
  /^(?:(\d{1,3})([a-c])?(?=\s*[-–.]\s|[._]\s*-|$)|(\d{2,3})([a-c])?(?=[ ._]|-\p{L}))/u;
/**
 * `north.station.live.0102.720p`, `0301 Harbor`: season and episode, two digits each. Not a
 * year.
 */
const FOUR = /(?:(?<=\p{L}{2,}[ ._]+)|^)(?!19|20)(\d{2})(\d{2})(?=[ ._]|$)/u;
/** `Glass Mirror - S02 - Special Winter Storm`: a season, and no number in it. */
const SEASON_ONLY = /(?<![\p{L}\d])s(\d{1,2})(?![\p{L}\d])/iu;
/** `Sky Voyager (TV-1979) - 01 - Special Edition`, `Copper Ridge - 321 - Long Night`. */
const BETWEEN_DASHES = /[ ._]-[ ._]+(\d{1,3})(?=[ ._]+-[ ._]|[ ._]*$|[ ._]+[[(])/u;
/** `Meadow Lane 101 (11-24-08)`, `nightshift_101_Cold Coffee`, `the.harbor.show.101.dvdrip`. */
const MIDDLE = /(?<=\p{L}{2,}[ ._]+)(\d{3})(?=[ ._]|$)/u;
/** `stfv 14 - Press Room`: a number after the show, before the title. */
const BEFORE_DASH = /(?<=\p{L}{2,}[ ._]+)(\d{1,3})(?=\s+[-–]\s)/u;
/** `Signal Zero 1`: a number closing the name, after words; not `Disc 1`. */
const CLOSING = /(?<=\p{L}[ ._]+)(?<!(?:disc|disk|cd|dvd|vol|volume|part|file)[ ._]+)(\d{1,2})$/iu;
const EPISODE =
  /(?<![\p{L}\d])(?:episode|ep|e)[ ._-]?(\d{1,3}|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)(?![\p{L}\d])/iu;
const PART = /(?<![\p{L}\d])(?:part|pt)[ ._-]?(\d{1,2})(?![\p{L}\d])/iu;

const NUMBER_WORDS: ReadonlyMap<string, number> = new Map(
  [
    'one',
    'two',
    'three',
    'four',
    'five',
    'six',
    'seven',
    'eight',
    'nine',
    'ten',
    'eleven',
    'twelve',
  ].map((word, index) => [word, index + 1]),
);

/** `NH - ` after `051 - `: what a few files write of their show before the title. */
const SHOW_INITIALS = /^[\s._-]*\p{Lu}{1,4}\s+-\s+/u;

/** The numbers a name reads, in the order they are tried: the first that is in it is the one. */
function marksOf(name: string): Mark | null {
  const seasonEpisode = SEASON_EPISODE.exec(name);
  if (seasonEpisode !== null) {
    const first = Number(seasonEpisode[2]);
    const more = Array.from((seasonEpisode[3] ?? '').matchAll(/\d+/g), (match) => Number(match[0]));
    const through = seasonEpisode[4] === undefined ? null : Number(seasonEpisode[4]);
    const numbers = [first, ...more];
    if (through !== null && through > first && through <= first + 5) {
      for (let n = first + 1; n <= through; n++) {
        numbers.push(n);
      }
    }
    return {
      index: seasonEpisode.index,
      length: seasonEpisode[0].length,
      season: Number(seasonEpisode[1]),
      numbers: [...new Set(numbers)],
    };
  }
  for (const pattern of [CROSS, WORDS, DOTTED, FOUR]) {
    const match = pattern.exec(name);
    const season = Number(match?.[1]);
    if (match !== null && season <= 40) {
      const first = Number(match[2]);
      const through = match[3] === undefined ? first : Number(match[3]);
      const numbers = [first];
      for (let n = first + 1; n <= through && n <= first + 5; n++) {
        numbers.push(n);
      }
      return { index: match.index, length: match[0].length, season, numbers };
    }
  }
  const aired = AIRED.exec(name);
  if (aired !== null) {
    const [, year = '', month = '', day = ''] = aired;
    if (Number(month) >= 1 && Number(month) <= 12 && Number(day) >= 1 && Number(day) <= 31) {
      return {
        index: aired.index,
        length: aired[0].length,
        season: null,
        numbers: [],
        aired: `${year}-${month}-${day}`,
      };
    }
  }
  const leading = LEADING.exec(name);
  if (leading !== null) {
    const digits = leading[1] ?? leading[3] ?? '';
    const letter = leading[2] ?? leading[4];
    return {
      index: 0,
      length: leading[0].length,
      season: null,
      numbers: [],
      leading: { n: Number(digits), digits },
      ...(letter === undefined ? {} : { part: 'abc'.indexOf(letter) + 1 }),
    };
  }
  // `Episode 3 - The Pitch`: the number the word says, not one before a dash.
  const episode = EPISODE.exec(name);
  if (episode !== null) {
    const word = (episode[1] ?? '').toLowerCase();
    const n = NUMBER_WORDS.get(word) ?? Number(word);
    const at = { index: episode.index, length: episode[0].length, season: null };
    // `Episode 101 - First Light`: season 1, or episode 101, as the other files of the show tell.
    return word.length === 3 && /^\d+$/u.test(word)
      ? { ...at, numbers: [], leading: { n, digits: word } }
      : { ...at, numbers: [n] };
  }
  for (const pattern of [BETWEEN_DASHES, MIDDLE, BEFORE_DASH]) {
    const match = pattern.exec(name);
    if (match !== null) {
      const digits = match[1] ?? '';
      return {
        index: match.index,
        length: match[0].length,
        season: null,
        numbers: [],
        leading: { n: Number(digits), digits },
      };
    }
  }
  for (const pattern of [PART, CLOSING]) {
    const match = pattern.exec(name);
    if (match !== null) {
      const word = (match[1] ?? '').toLowerCase();
      const n = NUMBER_WORDS.get(word) ?? Number(word);
      return { index: match.index, length: match[0].length, season: null, numbers: [n] };
    }
  }
  const season = SEASON_ONLY.exec(name);
  if (season !== null) {
    return {
      index: season.index,
      length: season[0].length,
      season: Number(season[1]),
      numbers: [],
    };
  }
  return null;
}

/** The name without the site it came from or the group that released it. */
function withoutSources(name: string): string {
  return name.normalize('NFC').replaceAll(SITE, ' ').trim().replace(LEADING_GROUP, '');
}

/**
 * Reads an episode out of the name of a file (without its extension). The styles it knows:
 *
 * - `Late Desk - S01E01 - Pilot`, `Work.Desk.S01E05.Night.Shift.720p.WEB-DL`, and
 *   `S05E20E21`, `S01E03-E04` for files that hold two episodes; `S00E49` for a special;
 * - `Corner House 1x1 Quiet Morning`, `Radio Desk [1.01] Pilot`, `Sidestage - 1.01 - Guest Star`,
 *   `Morning Desk Season 01 Episode 01 - A Room by the Pier`;
 * - `Episode 1 - The One With…`, `EP01 - …`, `Part.1`, whose season is their folder's;
 * - `051 - NH - Harbor Alarm`, `101a Red Tide`, `… - 01 - Special Edition`, settled with the
 *   other files of the show (see `settleLeading`);
 * - `Late.Night.2014.11.13.Clara.Novak`: shows numbered by the day.
 *
 * It guesses: what it returns is proposed to the user, never taken for known.
 */
export function parseEpisode(raw: string, maxYear: number): ParsedEpisode {
  const name = withoutSources(raw);
  const mark = marksOf(name);
  if (mark === null) {
    const parsed = parseName(name, { maxYear });
    return {
      show: '',
      showYear: null,
      season: null,
      numbers: [],
      leading: null,
      // `Disc 2` of a set, as part 2 of it.
      part: parsed.part?.sure === true ? parsed.part.n : null,
      aired: null,
      title: parsed.title === '' ? name : parsed.title,
      version: parsed.version,
    };
  }
  const before = name.slice(0, mark.index).replace(/[\s._-]+$/u, '');
  let after = name.slice(mark.index + mark.length);
  if (mark.leading !== undefined) {
    after = after.replace(SHOW_INITIALS, '');
  }
  const show = /[\p{L}\d]/u.test(before) ? parseName(before, { maxYear }) : null;
  const tail = readEpisodeTail(after);
  // `321 - Long Night (Part 2, Owen)`: one of the files of an episode, when others are too.
  const partSaid = PART.exec(after);
  return {
    show: show?.title ?? '',
    showYear: show?.year ?? null,
    season: mark.season,
    numbers: mark.numbers,
    leading: mark.leading ?? null,
    part: mark.part ?? (partSaid === null ? null : Number(partSaid[1])),
    aired: mark.aired ?? null,
    title: tail.title,
    version: [show?.version ?? '', tail.version].filter((part) => part !== '').join(' '),
  };
}

const SEASON_WORDS = '(?:season|series|saison|staffel|temporada|stagione|seizoen)';
const SEASON_ALONE = new RegExp(`^${SEASON_WORDS}[ ._-]*(\\d{1,2})$`, 'iu');
/** `Season II`. */
const SEASON_ROMAN = new RegExp(`^${SEASON_WORDS}[ ._-]*([ivx]{1,4})$`, 'iu');
const ROMAN: ReadonlyMap<string, number> = new Map(
  ['i', 'ii', 'iii', 'iv', 'v', 'vi', 'vii', 'viii', 'ix', 'x'].map((roman, index) => [
    roman,
    index + 1,
  ]),
);
const SEASON_IN = new RegExp(
  `(?<![\\p{L}])${SEASON_WORDS}[ ._-]*(\\d{1,2})(?![\\d])(?!\\s*(?:[-–,&+]|and|to)\\s*\\d)`,
  'iu',
);
const SEASONS =
  /(?:seasons|series|saisons)[ ._-]*\d{1,2}\s*(?:[-–,&+]|and|to)\s*\d{1,2}|(?<![\p{L}\d])s\d{1,2}\s*-\s*s?\d{1,2}(?![\p{L}\d])|season[ ._-]*\d{1,2}\s*(?:[,&+]|and)\s*\d{1,2}/iu;
const SHORT_SEASON = /(?<![\p{L}\d])s(\d{1,2})(?![\p{L}\d-])/iu;

/**
 * The season a folder holds: `Season 2`, `Series 2`, `S02`, `2`, `Season II`, `Copper Ridge - Season 1`,
 * `Glass.Mirror.Season.5.S05.1080p`, `River Town (Season 02) [720p]`; 0 for `Specials`. `null`
 * for none, and for several: `Season 1, 2 Complete`, `S01-S02`.
 */
export function seasonOfFolder(raw: string): number | null {
  const name = withoutSources(raw);
  if (/^specials?$/iu.test(name)) {
    return 0;
  }
  const alone = SEASON_ALONE.exec(name) ?? /^s(\d{1,2})$/iu.exec(name) ?? /^(\d{1,2})$/u.exec(name);
  if (alone !== null) {
    return Number(alone[1]);
  }
  const roman = ROMAN.get(SEASON_ROMAN.exec(name)?.[1]?.toLowerCase() ?? '');
  if (roman !== undefined) {
    return roman;
  }
  if (SEASONS.test(name)) {
    return null;
  }
  const found = SEASON_IN.exec(name) ?? SHORT_SEASON.exec(name);
  return found === null ? null : Number(found[1]);
}

/** What only says which seasons a folder holds, or how complete it is. */
const SEASONS_SAID = [
  /\(\s*(?:season|series)[ ._-]*\d{1,2}\s*\)/giu,
  /(?:seasons?|series|saisons?)[ ._-]*\d{1,2}(?:\s*(?:[-–,&+]|and|to)\s*\d{1,2})*/giu,
  /(?<![\p{L}\d])s\d{1,2}(?:\s*-\s*s?\d{1,2})?(?![\p{L}\d])/giu,
  /(?<![\p{L}\d])(?:the\s+)?complete(?:\s+series)?(?![\p{L}\d])/giu,
  /\s*(?:[+&]|and)\s*(?:extras|bonus)(?![\p{L}\d])/giu,
  /(?<![\p{L}\d])(?:dvd|disc|disk|vol(?:ume)?)[ ._-]*\d{1,2}(?:\s*of\s*\d{1,2})?(?![\p{L}\d])/giu,
];

/**
 * The show a folder is named after, and its year: `Lantern Bay (2006)`,
 * `West.Manor.2015.COMPLETE.SERIES.720p.WEB.WEBRip`, `Paper Circus - Seasons 1-2 + Extras`,
 * `VEX.S01E02.720p.WEB` (a folder for one episode). Empty when nothing of it is a name.
 */
export function readShowFolder(
  raw: string,
  maxYear: number,
): { name: string; year: number | null } {
  const episode = parseEpisode(raw, maxYear);
  if (episode.show !== '' && episode.season !== null && episode.numbers.length > 0) {
    return { name: episode.show, year: episode.showYear };
  }
  // `2021-03-14.The Late Evening Show`
  // `1. First Voyage`
  let name = withoutSources(raw)
    .replace(/^(?:19|20)\d{2}[.\- ]\d{2}[.\- ]\d{2}[ ._-]*/u, '')
    .replace(/^\d{1,2}\.\s+(?=\p{L})/u, '');
  if (!name.includes(' ')) {
    // A release name: its dots stand for spaces, and season words are only found between spaces.
    name = name.replaceAll(/[._]/g, ' ');
  }
  for (const said of SEASONS_SAID) {
    name = name.replaceAll(said, ' ');
  }
  const parsed = parseName(name, { maxYear });
  return { name: parsed.title, year: parsed.year };
}

/**
 * Settles what the three-digit numbers that the names of one show start with are
 * (`ParsedEpisode.leading`): a season and an episode (`101`, `214`, `550`) when all of them can be,
 * in the season of their folder if it has one; else they number the episodes among all those of
 * the show (`001`, `084`). Fewer digits always number the episodes themselves.
 */
export function settleLeading(
  leading: readonly {
    readonly n: number;
    readonly digits: string;
    readonly folderSeason: number | null;
  }[],
): 'season-episode' | 'episode' {
  const three = leading.filter((each) => each.digits.length === 3);
  const seasons = three.every(
    (each) =>
      !each.digits.startsWith('0') &&
      each.n % 100 >= 1 &&
      (each.folderSeason === null || each.folderSeason === Math.floor(each.n / 100)),
  );
  return three.length > 0 && seasons ? 'season-episode' : 'episode';
}
