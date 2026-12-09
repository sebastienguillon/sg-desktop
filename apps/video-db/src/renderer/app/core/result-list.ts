import { computed, signal } from '@angular/core';
import { createLogger } from '@sg/electron-kit/shared';
import type { SearchResult } from '@shared/model';

const log = createLogger('list');

/** Upper bound of cached rows; the oldest are dropped first. */
const ROW_CACHE_SIZE = 20_000;
const EMPTY_RESULT: SearchResult = { ids: new Int32Array(0), elapsedMs: 0 };

interface Request {
  /** Tells one query and sort order from another. */
  readonly key: string;
  readonly run: () => Promise<SearchResult>;
}

/**
 * The results of a search, the data of their rows and the row the keyboard is on: what a list of
 * files and a list of films share.
 *
 * Searching is "latest wins": one request in flight at most; keystrokes typed meanwhile collapse
 * into a single follow-up request, and stale results are never displayed. Rows are fetched for the
 * ids that are asked for, and kept.
 */
export class ResultList<Row extends { readonly id: number }> {
  private readonly load: (ids: number[]) => Promise<readonly Row[]>;

  private readonly result = signal(EMPTY_RESULT);
  readonly ids = computed(() => this.result().ids);
  readonly elapsedMs = computed(() => this.result().elapsedMs);
  readonly searched = signal(false);
  /** Increments when results for a new query or sort arrive (not on background refreshes). */
  readonly resultsVersion = signal(0);

  /** The row the keyboard is on; -1 when none. */
  readonly focusedIndex = signal(-1);
  readonly focusedId = computed(() => this.ids()[this.focusedIndex()]);

  private readonly rows = new Map<number, Row>();
  private readonly rowsVersion = signal(0);
  /** Cached rows known to be outdated: still shown, but fetched again when visible. */
  private readonly stale = new Set<number>();
  private readonly requested = new Set<number>();
  private readonly staleVersion = signal(0);
  /** Cached rows to mark outdated as soon as the next search result is applied. */
  private pendingInvalidate: Set<number> | 'all' | null = null;

  /** Changes when cached rows become stale; visible ranges should be re-ensured. */
  readonly invalidated = this.staleVersion.asReadonly();
  /** Increments each time rows are declared outdated. */
  private epoch = 0;
  private lastKey = '';
  private inFlight = false;
  private queued: Request | null = null;
  /** The row to put the keyboard on once it is among the results. */
  private wanted: number | null = null;

  constructor(load: (ids: number[]) => Promise<readonly Row[]>) {
    this.load = load;
  }

  /** The data of a row, if loaded. Reactive: re-evaluates when rows arrive. */
  row(id: number): Row | undefined {
    this.rowsVersion();
    return this.rows.get(id);
  }

  /** Fetches the rows that are not cached, or stale, in one batch. */
  ensureLoaded(ids: Iterable<number>): void {
    const missing: number[] = [];
    for (const id of ids) {
      if ((!this.rows.has(id) || this.stale.has(id)) && !this.requested.has(id)) {
        this.requested.add(id);
        missing.push(id);
      }
    }
    if (missing.length > 0) {
      void this.fetch(missing);
    }
  }

  focus(index: number): void {
    if (index >= 0 && index < this.ids().length) {
      this.focusedIndex.set(index);
    }
  }

  /** Puts the keyboard on the row `id`, now or as soon as the results hold it. */
  focusOn(id: number): void {
    const index = this.ids().indexOf(id);
    if (index >= 0) {
      this.focusedIndex.set(index);
    } else {
      this.wanted = id;
    }
  }

  /** Searches with `run`; `key` tells this query and sort order from the others. */
  search(key: string, run: () => Promise<SearchResult>): void {
    const request = { key, run };
    if (this.inFlight) {
      this.queued = request;
      return;
    }
    void this.run(request);
  }

  /** Marks cached rows as outdated (`null`: all of them); they refresh when next visible. */
  forget(ids: readonly number[] | null): void {
    this.epoch++;
    this.markStale(ids);
  }

  /**
   * Declares cached rows outdated (`null`: all of them) without waking listeners yet: they are
   * marked stale together with the next search result, so visible rows are fetched once, not twice.
   */
  deferForget(ids: readonly number[] | null): void {
    this.epoch++;
    this.queuePending(ids);
  }

  private queuePending(ids: readonly number[] | null): void {
    if (ids === null || this.pendingInvalidate === 'all') {
      this.pendingInvalidate = 'all';
      return;
    }
    if (this.pendingInvalidate === null) {
      this.pendingInvalidate = new Set(ids);
    } else {
      for (const id of ids) {
        this.pendingInvalidate.add(id);
      }
    }
  }

  private flushInvalidation(): void {
    const pending = this.pendingInvalidate;
    if (pending === null) {
      return;
    }
    this.pendingInvalidate = null;
    this.markStale(pending === 'all' ? null : pending);
  }

  private markStale(ids: Iterable<number> | null): void {
    let changed = false;
    for (const id of ids ?? this.rows.keys()) {
      if (this.rows.has(id)) {
        this.stale.add(id);
        changed = true;
      }
    }
    if (changed) {
      this.staleVersion.update((version) => version + 1);
    }
  }

  private async fetch(ids: readonly number[]): Promise<void> {
    const epoch = this.epoch;
    try {
      const rows = await this.load(Array.from(ids));
      for (const id of ids) {
        this.stale.delete(id);
        this.rows.delete(id);
      }
      for (const row of rows) {
        this.rows.set(row.id, row);
      }
      this.trimCache();
      this.rowsVersion.update((version) => version + 1);
    } catch (error) {
      log.error('Cannot load rows:', error);
    } finally {
      for (const id of ids) {
        this.requested.delete(id);
      }
    }
    // Rows were declared outdated while these were on their way: they may be the old ones.
    if (epoch !== this.epoch) {
      if (this.inFlight) {
        this.queuePending(ids);
      } else {
        this.markStale(ids);
      }
    }
  }

  private async run(request: Request): Promise<void> {
    this.inFlight = true;
    try {
      const result = await request.run();
      // A newer query is waiting: this result is already stale.
      if (this.queued === null) {
        this.flushInvalidation();
        this.apply(result, request.key === this.lastKey);
        if (request.key !== this.lastKey) {
          this.lastKey = request.key;
          this.resultsVersion.update((version) => version + 1);
        }
      }
    } catch (error) {
      log.error('Search failed:', error);
      if (this.queued === null) {
        this.flushInvalidation();
      }
    } finally {
      this.inFlight = false;
      const next = this.queued;
      this.queued = null;
      if (next) {
        void this.run(next);
      }
    }
  }

  /**
   * Shows `result`. `refresh`: the same search again, as rows changed; a row the keyboard was on
   * that is no longer listed (a film looked up, among those to look up) gives the keyboard to the
   * row that took its place.
   */
  private apply(result: SearchResult, refresh: boolean): void {
    this.searched.set(true);
    const previous = this.result().ids;
    // Keep the keyboard on the same row when it is still listed.
    const focused = this.wanted ?? this.focusedId();
    const before = this.focusedIndex();
    if (sameIds(previous, result.ids)) {
      this.result.set({ ...result, ids: previous });
    } else {
      this.result.set(result);
    }
    let index = focused === undefined ? -1 : result.ids.indexOf(focused);
    if (this.wanted !== null && index >= 0) {
      this.wanted = null;
    }
    if (index < 0 && refresh && this.wanted === null && before >= 0 && result.ids.length > 0) {
      index = Math.min(before, result.ids.length - 1);
    }
    this.focusedIndex.set(index);
  }

  private trimCache(): void {
    const excess = this.rows.size - ROW_CACHE_SIZE;
    if (excess <= 0) {
      return;
    }
    let removed = 0;
    for (const id of this.rows.keys()) {
      if (removed++ >= excess) {
        break;
      }
      this.rows.delete(id);
      this.stale.delete(id);
    }
  }
}

function sameIds(a: Int32Array, b: Int32Array): boolean {
  if (a.length !== b.length) {
    return false;
  }
  for (let index = 0; index < a.length; index++) {
    if (a[index] !== b[index]) {
      return false;
    }
  }
  return true;
}
