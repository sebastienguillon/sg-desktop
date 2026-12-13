/**
 * Rules for user-defined tag types and strict partial/full ISO-8601 date tags, shared by the
 * worker, the renderer, search and the tags export so that none of them can disagree.
 */

import { MAX_TAG_MARK_RUN, tagFold, tagKey, tagNameText, withoutUnseen } from './tag-names';

/** Tag types a library (or a tags export header) may hold, built-in types included. */
export const MAX_TAG_TYPES = 100;

/** Longest name of a tag type, in UTF-16 units. */
export const MAX_TAG_TYPE_NAME_LENGTH = 64;

/**
 * Curated icons a tag type may wear: every name matches a symbol of `@sg/ui`'s icon sprite.
 * Kept here as plain strings because `src/shared` is loaded by the worker too.
 */
export const TAG_TYPE_ICONS = [
  'calendar',
  'clock',
  'film',
  'folder-open',
  'image',
  'link',
  'map-pin',
  'music',
  'star',
  'tag',
  'tv',
  'user',
  'users',
] as const;

export type TagTypeIcon = (typeof TAG_TYPE_ICONS)[number];

const ICON_SET: ReadonlySet<string> = new Set(TAG_TYPE_ICONS);

/** Whether `value` is one of the icons a tag type may wear. */
export function isTagTypeIcon(value: unknown): value is TagTypeIcon {
  return typeof value === 'string' && ICON_SET.has(value);
}

/**
 * What kind of tags a type holds:
 * - `text`: ordinary tags searched by `<type>:<name>` (and the tags below them);
 * - `date`: strict partial or full ISO dates (`YYYY`, `YYYY-MM`, `YYYY-MM-DD`) searched by
 *   containment and date ranges (`date:2000`, `date:2000..2005`, `date:>=2000`).
 */
export type TagTypeKind = 'text' | 'date';

/** Minimal tag-type metadata needed by the search parser. */
export interface SearchTagType {
  readonly id: number;
  readonly key: string;
  readonly fold: string;
  readonly kind: TagTypeKind;
}

/** A built-in default tag type seeded by migration 6. */
export interface DefaultTagType {
  readonly key: string;
  readonly name: string;
  readonly icon: TagTypeIcon;
  readonly kind: TagTypeKind;
}

export const DEFAULT_TAG_TYPES: readonly DefaultTagType[] = [
  { key: 'date', name: 'Date', icon: 'calendar', kind: 'date' },
  { key: 'person', name: 'Person', icon: 'user', kind: 'text' },
  { key: 'place', name: 'Place', icon: 'map-pin', kind: 'text' },
];

/** Folded keys of the default tag types, for renderer defaults before types load. */
export const DEFAULT_TAG_TYPE_KEYS: ReadonlySet<string> = new Set(
  DEFAULT_TAG_TYPES.map((type) => type.key),
);

/**
 * Search keys built into the search bar (plus `has`, reserved for future existence filters): no tag
 * type may take one of them as its key.
 */
export const RESERVED_TAG_TYPE_KEYS: ReadonlySet<string> = new Set([
  'tag',
  'tags',
  't',
  'type',
  'kind',
  'is',
  'ext',
  'format',
  'size',
  'in',
  'folder',
  'path',
  'has',
]);

const LONG_MARK_RUN = new RegExp(`(?<!\\p{M})\\p{M}{${MAX_TAG_MARK_RUN + 1}}`, 'u');
/**
 * A tag type name doubles as its `<type>:` search prefix: it starts with a letter or digit and
 * holds only letters, digits, combining marks, hyphens and underscores (no spaces or punctuation
 * that the search tokenizer treats specially).
 */
const VALID_TYPE_NAME = /^[\p{L}\p{N}][\p{L}\p{N}\p{M}_-]*$/u;
const DATE_PATTERN = /^(\d{4})(?:-(\d{2})(?:-(\d{2}))?)?$/;

/** Why a tag type name is refused. */
export type TagTypeNameProblem = 'empty' | 'tooLong' | 'marks' | 'characters' | 'reserved';

export type TagTypeNameCheck =
  | { readonly ok: true; readonly name: string }
  | { readonly ok: false; readonly problem: TagTypeNameProblem };

/**
 * Checks and normalizes a tag type name: Unicode NFC, trimmed, single token without whitespace,
 * unseen characters or search-syntax punctuation, and never a built-in search keyword.
 */
export function normalizeTagTypeName(input: string): TagTypeNameCheck {
  if (input.length > MAX_TAG_TYPE_NAME_LENGTH) {
    return { ok: false, problem: 'tooLong' };
  }
  if (LONG_MARK_RUN.test(input) || LONG_MARK_RUN.test(withoutUnseen(input))) {
    return { ok: false, problem: 'marks' };
  }
  const name = tagNameText(input);
  const compared = withoutUnseen(name);
  if (LONG_MARK_RUN.test(name) || LONG_MARK_RUN.test(compared)) {
    return { ok: false, problem: 'marks' };
  }
  if (compared === '') {
    return { ok: false, problem: 'empty' };
  }
  if (name.length > MAX_TAG_TYPE_NAME_LENGTH) {
    return { ok: false, problem: 'tooLong' };
  }
  if (compared !== name || !VALID_TYPE_NAME.test(name)) {
    return { ok: false, problem: 'characters' };
  }
  if (RESERVED_TAG_TYPE_KEYS.has(tagFold(name))) {
    return { ok: false, problem: 'reserved' };
  }
  return { ok: true, name };
}

/** Lower-cased NFC key of a valid tag type name (`Date` → `date`). */
export function tagTypeKey(name: string): string {
  return tagKey(name);
}

/** Accent-folded key of a tag type name, unique across types so search prefixes never collide. */
export function tagTypeFold(name: string): string {
  return tagFold(name);
}

/**
 * The search term for a tag carrying `typeKey` (`person:Ana`, `place:"New York"`, `date:2000`, or
 * `date:=2000` with `exact`). Quoted when the value holds whitespace.
 */
export function typedTagTerm(typeKey: string, name: string, exact = false): string {
  const value = `${exact ? '=' : ''}${name}`;
  return /\s/.test(value) ? `${typeKey}:"${value}"` : `${typeKey}:${value}`;
}

/** A sentence for a refused tag type name. */
export function describeTagTypeNameProblem(problem: TagTypeNameProblem): string {
  switch (problem) {
    case 'empty':
      return 'A tag type needs a name.';
    case 'tooLong':
      return `A tag type name cannot be longer than ${MAX_TAG_TYPE_NAME_LENGTH.toLocaleString('en')} characters.`;
    case 'marks':
      return 'A tag type name cannot contain this many combining marks in a row.';
    case 'characters':
      return 'A tag type name must start with a letter or a digit and contain only letters, digits, hyphens or underscores.';
    case 'reserved':
      return 'This name is reserved for the search syntax.';
  }
}

/** Closed calendar interval for a date tag, as `YYYYMMDD` integers. */
export interface DateBounds {
  readonly start: number;
  readonly end: number;
  readonly precision: 'year' | 'month' | 'day';
}

/**
 * Parses a strict partial or full ISO-8601 date (`YYYY`, `YYYY-MM`, or `YYYY-MM-DD`) into its
 * closed `YYYYMMDD` bounds; `null` for any invalid calendar date or other format.
 */
export function parseDateTag(name: string): DateBounds | null {
  const match = DATE_PATTERN.exec(name);
  if (!match) {
    return null;
  }
  const year = Number(match[1]);
  if (year < 1 || year > 9999) {
    return null;
  }
  const monthText = match[2];
  if (monthText === undefined) {
    return {
      start: year * 10_000 + 101,
      end: year * 10_000 + 1231,
      precision: 'year',
    };
  }
  const month = Number(monthText);
  if (month < 1 || month > 12) {
    return null;
  }
  const lastDay = daysInMonth(year, month);
  const dayText = match[3];
  if (dayText === undefined) {
    return {
      start: year * 10_000 + month * 100 + 1,
      end: year * 10_000 + month * 100 + lastDay,
      precision: 'month',
    };
  }
  const day = Number(dayText);
  if (day < 1 || day > lastDay) {
    return null;
  }
  const exact = year * 10_000 + month * 100 + day;
  return { start: exact, end: exact, precision: 'day' };
}

/** One item in a `date:` search term (`date:2000`, `date:=2000`, `date:2000..2005`, `date:>=2000`). */
export type DateQueryItem =
  /** `date:=2000`: only the tag with this exact precision and value (no narrower dates or children). */
  | { readonly kind: 'exact'; readonly start: number; readonly end: number }
  /**
   * Containment interval (`date_start >= min` and `date_end <= max`, in `YYYYMMDD`): a `null` end
   * is unbounded.
   */
  | { readonly kind: 'range'; readonly min: number | null; readonly max: number | null };

/**
 * Parses one item of a `date:` term (`2000`, `2000-01`, `2000-12-31`, `=2000`, `2000..2005`,
 * `>=2000`, `>2000`, `<=2000`, `<2000`); `null` when incomplete or not a valid calendar date.
 */
export function parseDateQueryItem(item: string): DateQueryItem | null {
  const trimmed = withoutUnseen(item);
  if (trimmed === '') {
    return null;
  }
  if (trimmed.startsWith('=')) {
    const exact = parseDateTag(trimmed.slice(1).trim());
    return exact ? { kind: 'exact', start: exact.start, end: exact.end } : null;
  }
  const between = /^(.+)\.\.(.+)$/.exec(trimmed);
  if (between) {
    const left = parseDateTag((between[1] ?? '').trim());
    const right = parseDateTag((between[2] ?? '').trim());
    return left && right ? { kind: 'range', min: left.start, max: right.end } : null;
  }
  const comparison = /^(>=|<=|>|<)(.+)$/.exec(trimmed);
  if (comparison) {
    const target = parseDateTag((comparison[2] ?? '').trim());
    if (!target) {
      return null;
    }
    switch (comparison[1]) {
      case '>=':
        return { kind: 'range', min: target.start, max: null };
      case '>':
        return { kind: 'range', min: target.end + 1, max: null };
      case '<=':
        return { kind: 'range', min: null, max: target.end };
      case '<':
        return { kind: 'range', min: null, max: target.start - 1 };
      default:
        return null;
    }
  }
  const single = parseDateTag(trimmed);
  return single ? { kind: 'range', min: single.start, max: single.end } : null;
}

function daysInMonth(year: number, month: number): number {
  switch (month) {
    case 2:
      return isLeapYear(year) ? 29 : 28;
    case 4:
    case 6:
    case 9:
    case 11:
      return 30;
    default:
      return 31;
  }
}

function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}
