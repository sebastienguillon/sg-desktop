import type { SearchRequest, SearchResult } from '@shared/model';
import type { SearchTagType } from '@shared/tag-types';
import type { Statement } from 'better-sqlite3';
import { performance } from 'node:perf_hooks';
import type { Catalog } from '../catalog/catalog-file';
import type { CatalogLocator } from '../catalog/catalog-locator';
import type { Db } from '../database/database';
import { CatalogTextIndex, type CanonicalRow } from './catalog-text';
import { compileQuery } from './query-compiler';
import type { Clause } from './query-parser';
import { parseQuery } from './query-parser';

const STATEMENT_CACHE_SIZE = 64;

export class SearchService {
  private readonly db: Db;
  private readonly offlineRootIds: () => readonly number[];
  private readonly tagTypes: () => readonly SearchTagType[];
  private catalog?: CatalogTextIndex;
  private catalogQuery: (() => (term: string) => number[]) | null = null;
  /** Prepared statements by SQL text; a query's shape repeats a lot while typing. */
  private readonly statements = new Map<string, Statement<(string | number)[], number>>();

  constructor(
    db: Db,
    offlineRootIds: () => readonly number[],
    tagTypes: () => readonly SearchTagType[] = () => [],
  ) {
    this.db = db;
    this.offlineRootIds = offlineRootIds;
    this.tagTypes = tagTypes;
  }

  setCatalog(
    catalog: Catalog | null,
    locator: () => CatalogLocator,
    canonicalRow?: CanonicalRow,
  ): void {
    if (catalog) {
      this.catalog ??= new CatalogTextIndex(this.db);
    }
    this.catalog?.replace(catalog?.rows ?? []);
    const index = this.catalog;
    this.catalogQuery = catalog && index ? () => index.query(locator, canonicalRow) : null;
  }

  search(
    request: SearchRequest,
    clauses: readonly Clause[] = parseQuery(request.query, this.tagTypes()),
  ): SearchResult {
    const started = performance.now();
    const find = this.catalogQuery?.();
    const { sql, params } = compileQuery(clauses, request.sort, {
      offlineRootIds: this.offlineRootIds(),
      ...(find && { catalogFiles: find }),
    });
    const ids = this.statement(sql).all(...params);
    return { ids: Int32Array.from(ids), elapsedMs: performance.now() - started };
  }

  private statement(sql: string): Statement<(string | number)[], number> {
    let statement = this.statements.get(sql);
    if (statement) {
      // Refresh recency.
      this.statements.delete(sql);
    } else {
      statement = this.db.prepare<(string | number)[], number>(sql).pluck();
      if (this.statements.size >= STATEMENT_CACHE_SIZE) {
        const oldest = this.statements.keys().next();
        if (oldest.done !== true) {
          this.statements.delete(oldest.value);
        }
      }
    }
    this.statements.set(sql, statement);
    return statement;
  }
}
