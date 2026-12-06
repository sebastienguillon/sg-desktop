import type { SearchRequest, SearchResult, SortOrder } from '@shared/model';
import type { Db } from '../database/database';
import type { FileFilter, QueryTerm } from './query';
import { parseQuery } from './query';

/** The trigram index finds text of three characters or more; shorter text is looked for with LIKE. */
const TRIGRAM = 3;

const FILTERS: Readonly<Record<FileFilter, string>> = {
  missing: 'f.missing_since IS NOT NULL',
  present: 'f.missing_since IS NULL',
  unreadable: 'f.signature IS NULL',
  duplicate: `(f.missing_since IS NULL AND f.signature IS NOT NULL AND EXISTS (
    SELECT 1 FROM files d
    WHERE d.size = f.size AND d.signature = f.signature AND d.id <> f.id
      AND d.missing_since IS NULL))`,
  nofilm: 'NOT EXISTS (SELECT 1 FROM title_files l WHERE l.file_id = f.id)',
};

const ORDER: Readonly<Record<SortOrder['field'], (direction: string) => string>> = {
  name: (direction) => `f.name COLLATE NOCASE ${direction}, f.id ${direction}`,
  folder: (direction) =>
    `f.dir COLLATE NOCASE ${direction}, f.name COLLATE NOCASE ${direction}, f.id ${direction}`,
  modified: (direction) => `f.mtime_ms ${direction}, f.id ${direction}`,
  size: (direction) => `f.size ${direction}, f.id ${direction}`,
};

/** Finds files by what was typed in the search field (see `parseQuery`). */
export class SearchService {
  private readonly db: Db;

  constructor(db: Db) {
    this.db = db;
  }

  search({ query, sort }: SearchRequest): SearchResult {
    const started = performance.now();
    const conditions: string[] = [];
    const parameters: string[] = [];
    for (const term of parseQuery(query)) {
      conditions.push(condition(term, parameters));
    }
    const where = conditions.length === 0 ? '' : `WHERE ${conditions.join(' AND ')}`;
    const direction = sort.direction === 'desc' ? 'DESC' : 'ASC';
    const rows = this.db
      .prepare<string[], number>(
        `SELECT f.id FROM files f ${where} ORDER BY ${ORDER[sort.field](direction)}`,
      )
      .pluck()
      .all(...parameters);
    return { ids: Int32Array.from(rows), elapsedMs: performance.now() - started };
  }
}

/** The SQL condition of `term`, its values appended to `parameters`. */
function condition(term: QueryTerm, parameters: string[]): string {
  const not = term.negated ? 'NOT ' : '';
  if (term.kind === 'is') {
    return `${not}${FILTERS[term.filter]}`;
  }
  if (Array.from(term.text).length >= TRIGRAM) {
    // A quoted string, to FTS5, is text to find as it is: none of it is query syntax.
    parameters.push(`"${term.text.replaceAll('"', '""')}"`);
    return `f.id ${not}IN (SELECT rowid FROM files_fts WHERE files_fts MATCH ?)`;
  }
  const pattern = `%${term.text.replaceAll(/[\\%_]/g, '\\$&')}%`;
  parameters.push(pattern, pattern);
  return `${not}(f.name LIKE ? ESCAPE '\\' OR f.dir LIKE ? ESCAPE '\\')`;
}
