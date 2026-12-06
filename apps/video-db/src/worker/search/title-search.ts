import type { FolderKind, SearchResult, TitleSearchRequest, TitleSortField } from '@shared/model';
import type { Db } from '../database/database';
import { NEW_SHOWS_SINCE, NEW_SINCE } from '../library/settings-repository';
import { likeText } from '../titles/titles-repository';
import type { TitleField, TitleFilter, TitleTerm } from './title-query';
import { parseTitleQuery } from './title-query';

/** The trigram index finds text of three characters or more; shorter text is looked for with LIKE. */
const TRIGRAM = 3;

const HAS_COPY = 'EXISTS (SELECT 1 FROM title_files l WHERE l.title_id = t.id AND l.extra = 0)';

/** The start of the last scan that found new files (see `SettingsRepository.setNewSince`). */
const NEW_SINCE_SQL = `(SELECT CAST(value AS INTEGER) FROM settings WHERE key = '${NEW_SINCE}')`;
const NEW_SHOWS_SINCE_SQL = `(SELECT CAST(value AS INTEGER) FROM settings WHERE key = '${NEW_SHOWS_SINCE}')`;

/** A film the last scan that found new files made, or gave a new file to. */
const IS_NEW = `(t.created_at >= ${NEW_SINCE_SQL} OR EXISTS (
    SELECT 1 FROM title_files l JOIN files f ON f.id = l.file_id
    WHERE l.title_id = t.id AND f.added_at >= ${NEW_SINCE_SQL}))`;

const FILTERS: Readonly<Record<TitleFilter, string>> = {
  proposed: `t.status = 'proposed'`,
  confirmed: `t.status = 'confirmed'`,
  seen: 't.seen = 1',
  unseen: 't.seen = 0',
  rated: 't.rating IS NOT NULL',
  missing: `(${HAS_COPY} AND NOT EXISTS (
    SELECT 1 FROM title_files l JOIN files f ON f.id = l.file_id
    WHERE l.title_id = t.id AND l.extra = 0 AND f.missing_since IS NULL))`,
  nofile: `NOT ${HAS_COPY}`,
  lookedup: 't.tmdb_id IS NOT NULL',
  unmatched: '(t.lookup_miss IS NOT NULL AND t.looked_up_at IS NULL)',
  new: IS_NEW,
};

/** The episodes of show `t`, as `u`. */
const EPISODES =
  'SELECT 1 FROM episodes e JOIN titles u ON u.id = e.title_id WHERE e.show_id = t.id';
/** The copies of the episodes of show `t`, as `l`. */
const EPISODE_COPIES = `SELECT 1 FROM episodes e JOIN title_files l ON l.title_id = e.title_id
  WHERE e.show_id = t.id AND l.extra = 0`;

/** A show the last scan of series folders that found new files made, or gave a new file to. */
const SHOW_IS_NEW = `(t.created_at >= ${NEW_SHOWS_SINCE_SQL} OR EXISTS (
    SELECT 1 FROM title_files l JOIN files f ON f.id = l.file_id
    WHERE (l.title_id = t.id OR l.title_id IN (SELECT title_id FROM episodes WHERE show_id = t.id))
      AND f.added_at >= ${NEW_SHOWS_SINCE_SQL}))`;

/** What `is:` finds of a show: seen and unseen are about its episodes, as its files are. */
const SHOW_FILTERS: Readonly<Record<TitleFilter, string>> = {
  ...FILTERS,
  seen: `(EXISTS (${EPISODES}) AND NOT EXISTS (${EPISODES} AND u.seen = 0))`,
  unseen: `EXISTS (${EPISODES} AND u.seen = 0)`,
  missing: `(EXISTS (${EPISODE_COPIES}) AND NOT EXISTS (
    ${EPISODE_COPIES} AND l.file_id IN (SELECT id FROM files WHERE missing_since IS NULL)))`,
  nofile: `NOT EXISTS (${EPISODE_COPIES})`,
  new: SHOW_IS_NEW,
};

/** How many films, or shows, `is:new` finds. */
export function countNew(db: Db, kind: FolderKind): number {
  const sql =
    kind === 'films'
      ? `SELECT COUNT(*) FROM titles t WHERE t.kind = 'film' AND ${IS_NEW}`
      : `SELECT COUNT(*) FROM titles t WHERE t.kind = 'show' AND ${SHOW_IS_NEW}`;
  return db.prepare<[], number>(sql).pluck().get() ?? 0;
}

const ORDER: Readonly<Record<TitleSortField, (direction: string) => string>> = {
  name: (direction) => `t.sort_key ${direction}, t.year ${direction}, t.id ${direction}`,
  // Films without a year come last, whichever way the years go.
  year: (direction) => `t.year IS NULL, t.year ${direction}, t.sort_key, t.id`,
  added: (direction) => `t.created_at ${direction}, t.sort_key, t.id`,
};

type Parameter = string | number;

/**
 * Finds films, or shows, by what was typed in their search field (see `parseTitleQuery`). A show is
 * found by what is typed when it or one of its episodes is; `is:`, `year:` and `rating:` are about
 * the show itself, but for `is:seen` (all its episodes are), `is:unseen` (one is not), `is:missing`
 * and `is:nofile` (about the files of its episodes).
 */
export class TitleSearch {
  private readonly db: Db;

  constructor(db: Db) {
    this.db = db;
  }

  /** Ids of the films that match, in display order. */
  search(request: TitleSearchRequest): SearchResult {
    return this.run(request, 'film');
  }

  /** Ids of the shows that match, in display order. */
  searchShows(request: TitleSearchRequest): SearchResult {
    return this.run(request, 'show');
  }

  private run({ query, sort }: TitleSearchRequest, kind: 'film' | 'show'): SearchResult {
    const started = performance.now();
    const terms = parseTitleQuery(query);
    const parameters: Parameter[] = [];
    const conditions = [
      `t.kind = '${kind}'`,
      ...terms.map((term) =>
        kind === 'film' ? condition(term, parameters) : showCondition(term, parameters),
      ),
    ];
    const direction = sort.direction === 'desc' ? 'DESC' : 'ASC';
    // By name, the films whose title is what was typed come before those found by a credit.
    const rank = sort.field === 'name' ? rankOf(terms, parameters) : '';
    const rows = this.db
      .prepare<Parameter[], number>(
        `SELECT t.id FROM titles t LEFT JOIN title_text x ON x.title_id = t.id
         WHERE ${conditions.join(' AND ')} ORDER BY ${rank}${ORDER[sort.field](direction)}`,
      )
      .pluck()
      .all(...parameters);
    return { ids: Int32Array.from(rows), elapsedMs: performance.now() - started };
  }
}

/**
 * The SQL condition of `term` for show `t`, its values appended to `parameters`: text is found in
 * the show or in one of its episodes.
 */
function showCondition(term: TitleTerm, parameters: Parameter[]): string {
  if (term.kind === 'is') {
    return `${term.negated ? 'NOT ' : ''}${SHOW_FILTERS[term.filter]}`;
  }
  if (term.kind !== 'text' && term.kind !== 'field') {
    return condition(term, parameters);
  }
  const inner = condition({ ...term, negated: false }, parameters);
  return `${term.negated ? 'NOT ' : ''}t.id IN (
    SELECT COALESCE(e.show_id, t.id) FROM titles t
    LEFT JOIN title_text x ON x.title_id = t.id
    LEFT JOIN episodes e ON e.title_id = t.id
    WHERE t.kind IN ('show', 'episode') AND ${inner})`;
}

function long(text: string): boolean {
  return Array.from(text).length >= TRIGRAM;
}

/** `text` as FTS5 takes it literally: a quoted string, none of it query syntax. */
function quoted(text: string): string {
  return `"${text.replaceAll('"', '""')}"`;
}

function like(text: string): string {
  return `%${likeText(text)}%`;
}

/** The SQL condition of `term`, its values appended to `parameters`. */
function condition(term: TitleTerm, parameters: Parameter[]): string {
  const not = term.negated ? 'NOT ' : '';
  switch (term.kind) {
    case 'is':
      return `${not}${FILTERS[term.filter]}`;
    case 'year':
      parameters.push(term.from, term.to);
      return `${not}(t.year IS NOT NULL AND t.year BETWEEN ? AND ?)`;
    case 'rating':
      parameters.push(term.min);
      return `${not}(t.rating IS NOT NULL AND t.rating >= ?)`;
    case 'field':
      return `${not}${inField(term.field, term.folded, parameters)}`;
    case 'text':
      return `${not}(${anywhere(term.text, term.folded, parameters).join(' OR ')})`;
  }
}

function inField(field: TitleField, folded: string, parameters: Parameter[]): string {
  if (long(folded)) {
    parameters.push(`${field} : ${quoted(folded)}`);
    return 't.id IN (SELECT rowid FROM title_fts WHERE title_fts MATCH ?)';
  }
  parameters.push(like(folded));
  return `x.${field} LIKE ? ESCAPE '\\'`;
}

/** The places where a word may be found: the text of the film, its year, its files. */
function anywhere(text: string, folded: string, parameters: Parameter[]): string[] {
  const places: string[] = [];
  if (long(folded)) {
    parameters.push(quoted(folded));
    places.push('t.id IN (SELECT rowid FROM title_fts WHERE title_fts MATCH ?)');
  } else if (folded !== '') {
    const pattern = like(folded);
    parameters.push(pattern, pattern, pattern, pattern);
    places.push(
      `x.names LIKE ? ESCAPE '\\'`,
      `x.directors LIKE ? ESCAPE '\\'`,
      `x.actors LIKE ? ESCAPE '\\'`,
      `x.characters LIKE ? ESCAPE '\\'`,
    );
  }
  if (/^\d{4}$/.test(folded)) {
    parameters.push(Number(folded));
    places.push('t.year = ?');
  }
  if (long(text)) {
    parameters.push(quoted(text));
    places.push(`t.id IN (
      SELECT l.title_id FROM title_files l
      WHERE l.file_id IN (SELECT rowid FROM files_fts WHERE files_fts MATCH ?))`);
  } else {
    const pattern = like(text);
    parameters.push(pattern, pattern);
    places.push(`t.id IN (
      SELECT l.title_id FROM title_files l JOIN files f ON f.id = l.file_id
      WHERE f.name LIKE ? ESCAPE '\\' OR f.dir LIKE ? ESCAPE '\\')`);
  }
  return places;
}

/**
 * What puts the films named as typed first: 0 for the very title, 1 for a title that starts so, 2
 * for a title that holds every word, 3 for a film found otherwise. Empty when no word was typed.
 */
function rankOf(terms: readonly TitleTerm[], parameters: Parameter[]): string {
  const words = terms.flatMap((term) =>
    term.kind === 'text' && !term.negated && term.folded !== '' ? [term.folded] : [],
  );
  if (words.length === 0) {
    return '';
  }
  const typed = words.join(' ');
  parameters.push(typed, `${likeText(typed)}%`, ...words.map(like));
  const every = words.map(() => `x.names LIKE ? ESCAPE '\\'`).join(' AND ');
  return `CASE WHEN t.sort_key = ? THEN 0 WHEN t.sort_key LIKE ? ESCAPE '\\' THEN 1
    WHEN ${every} THEN 2 ELSE 3 END, `;
}
