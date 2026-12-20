import { computed, effect, inject, Injectable, signal, untracked } from '@angular/core';
import { ipcErrorMessage } from '@sg/ui';
import { createLogger } from '@sg/electron-kit/shared';
import type {
  DeletePreview,
  FileContextMenuAction,
  FileSummary,
  IndexStatus,
  SearchRequest,
  SearchResult,
  TrashFilesResult,
} from '@shared/model';
import { holdsFreeText, holdsTagOrText } from '../browser/query-terms';
import { DESKTOP } from './desktop';
import { PreferencesStore } from './preferences-store';
import { TagTypesStore } from './tag-types-store';
import { WorkerClient } from './worker-client';

const log = createLogger('library');

/** Upper bound of cached tile summaries; the oldest are dropped first. */
const SUMMARY_CACHE_SIZE = 20_000;
const EMPTY_RESULT: SearchResult = { ids: new Int32Array(0), elapsedMs: 0 };

export type SelectMode = 'replace' | 'toggle' | 'range' | 'add-range' | 'focus';

/**
 * Search results, tile data and selection for the browser view.
 *
 * Searching is "latest wins": one request in flight at most; keystrokes typed meanwhile collapse
 * into a single follow-up request, and stale results are never displayed.
 */
@Injectable({ providedIn: 'root' })
export class LibraryStore {
  private readonly worker = inject(WorkerClient);
  private readonly desktop = inject(DESKTOP);
  private readonly preferences = inject(PreferencesStore);
  private readonly tagTypesStore = inject(TagTypesStore);

  readonly query = signal('');
  private readonly result = signal(EMPTY_RESULT);
  readonly ids = computed(() => this.result().ids);
  readonly elapsedMs = computed(() => this.result().elapsedMs);
  readonly searched = signal(false);
  /** Increments when results for a new query or sort arrive (not on background refreshes). */
  readonly resultsVersion = signal(0);
  readonly status = signal<IndexStatus | null>(null);

  readonly selection = signal<ReadonlySet<number>>(new Set());
  readonly focusedIndex = signal(-1);
  readonly focusedId = computed(() => this.ids()[this.focusedIndex()]);
  /** Item at the top of the grid, so that leaving and re-entering the view keeps the position. */
  scrollAnchor = 0;

  private readonly summaries = new Map<number, FileSummary>();
  private readonly summariesVersion = signal(0);
  /** Cached summaries known to be outdated: still shown, but fetched again when visible. */
  private readonly stale = new Set<number>();
  private readonly requested = new Set<number>();
  /** In-flight summary ids invalidated before `getFiles` returned: marked stale on arrival. */
  private readonly invalidatedInFlight = new Set<number>();
  private readonly staleVersion = signal(0);
  private readonly thumbRetries = new Map<number, number>();
  private readonly thumbRetryVersion = signal(0);

  /** Changes when cached summaries become stale; visible ranges should be re-ensured. */
  readonly invalidated = this.staleVersion.asReadonly();
  private anchorIndex: number | null = null;
  /** Selection kept before an additive range (`Ctrl/⌘+Shift`), so shrinking drops only its end. */
  private rangeBase: ReadonlySet<number> | null = null;
  private lastAddRangeResult: ReadonlySet<number> | null = null;
  private lastRequestKey = '';
  private inFlight = false;
  private queued: SearchRequest | null = null;

  constructor() {
    effect(() => {
      const request: SearchRequest = { query: this.query(), sort: this.preferences.sort() };
      this.worker.generation();
      untracked(() => {
        this.search(request);
      });
    });
    effect(() => {
      this.worker.generation();
      untracked(() => {
        this.worker
          .call('getStatus')
          .then((status) => {
            this.status.set(status);
          })
          .catch((error: unknown) => {
            log.error('Cannot load status:', error);
          });
      });
    });
    this.worker.on('status', (status) => {
      this.status.set(status);
    });
    this.worker.on('filesChanged', ({ ids }) => {
      this.forget(ids);
      this.search({ query: this.query(), sort: this.preferences.sort() });
    });
    this.worker.on('mediaChanged', ({ ids }) => {
      this.forget(ids);
      if (ids.length > 0) {
        for (const id of ids) {
          this.thumbRetries.set(id, (this.thumbRetries.get(id) ?? 0) + 1);
        }
        this.thumbRetryVersion.update((version) => version + 1);
      }
    });
    // Adding France above Paris makes `tag:France` find the files tagged Paris, though no file
    // changed. Other searches find the same files: they are not run again for nothing.
    this.worker.on('tagDefinitionsChanged', () => {
      const query = this.query();
      if (holdsTagOrText(query)) {
        this.search({ query, sort: this.preferences.sort() });
      }
    });
    this.worker.on('catalogChanged', () => {
      const query = this.query();
      if (holdsFreeText(query, this.tagTypesStore.keys())) {
        this.search({ query, sort: this.preferences.sort() });
      }
    });
  }

  /** Summary for a tile, if loaded. Reactive: re-evaluates when summaries arrive. */
  summary(id: number): FileSummary | undefined {
    this.summariesVersion();
    return this.summaries.get(id);
  }

  /** Monotonic retry key for a tile's thumbnail: increments on worker restart and `mediaChanged`. */
  thumbnailRetry(id: number): number {
    this.thumbRetryVersion();
    return this.worker.generation() + (this.thumbRetries.get(id) ?? 0);
  }

  /** Fetches summaries that are not cached, or stale, in one batch. */
  ensureLoaded(ids: Iterable<number>): void {
    const missing: number[] = [];
    for (const id of ids) {
      if ((!this.summaries.has(id) || this.stale.has(id)) && !this.requested.has(id)) {
        this.requested.add(id);
        missing.push(id);
      }
    }
    if (missing.length === 0) {
      return;
    }
    this.worker
      .call('getFiles', missing)
      .then((files) => {
        let invalidated = false;
        for (const id of missing) {
          this.requested.delete(id);
          this.summaries.delete(id);
          if (this.invalidatedInFlight.delete(id)) {
            this.stale.add(id);
            invalidated = true;
          } else {
            this.stale.delete(id);
          }
        }
        for (const file of files) {
          this.summaries.set(file.id, file);
        }
        this.trimCache();
        this.summariesVersion.update((version) => version + 1);
        if (invalidated) {
          this.staleVersion.update((version) => version + 1);
        }
      })
      .catch((error: unknown) => {
        for (const id of missing) {
          this.requested.delete(id);
          this.invalidatedInFlight.delete(id);
        }
        log.error('Cannot load files:', error);
      });
  }

  select(index: number, mode: SelectMode): void {
    const ids = this.ids();
    const id = ids[index];
    if (id === undefined) {
      return;
    }
    switch (mode) {
      case 'replace':
        this.selection.set(new Set([id]));
        this.anchorIndex = index;
        this.resetRangeBase();
        break;
      case 'toggle': {
        const next = new Set(this.selection());
        if (!next.delete(id)) {
          next.add(id);
        }
        this.selection.set(next);
        this.anchorIndex = index;
        this.resetRangeBase();
        break;
      }
      case 'range': {
        const anchor = this.anchorIndex ?? index;
        this.anchorIndex = anchor;
        this.selection.set(
          new Set(ids.subarray(Math.min(anchor, index), Math.max(anchor, index) + 1)),
        );
        this.resetRangeBase();
        break;
      }
      case 'add-range': {
        const base =
          this.rangeBase !== null && this.selection() === this.lastAddRangeResult
            ? this.rangeBase
            : this.selection();
        const anchor = this.anchorIndex ?? index;
        this.anchorIndex = anchor;
        const next = new Set(base);
        const from = Math.min(anchor, index);
        const to = Math.max(anchor, index);
        for (let i = from; i <= to; i++) {
          const rangeId = ids[i];
          if (rangeId !== undefined) {
            next.add(rangeId);
          }
        }
        this.rangeBase = base;
        this.lastAddRangeResult = next;
        this.selection.set(next);
        break;
      }
      case 'focus':
        break;
    }
    this.focusedIndex.set(index);
  }

  selectAll(): void {
    this.selection.set(new Set(this.ids()));
    this.resetRangeBase();
  }

  clearSelection(): void {
    this.selection.set(new Set());
    this.anchorIndex = null;
    this.resetRangeBase();
  }

  /**
   * Stars the files, or takes their star. Their tiles show it at once; rejects, with their tiles
   * as the worker has them, when the change could not be made.
   */
  async setFavorite(ids: readonly number[], favorite: boolean): Promise<void> {
    this.showFavorite(ids, favorite);
    try {
      await this.worker.call('setFavorite', ids, favorite);
    } catch (error) {
      log.error('Cannot change favorites:', error);
      this.forget(ids);
      throw error;
    }
  }

  /** Takes the star from the files if all of them have it, and stars them all otherwise. */
  async toggleFavorite(ids: readonly number[]): Promise<void> {
    try {
      this.showFavorite(ids, await this.worker.call('toggleFavorite', ids));
    } catch (error) {
      log.error('Cannot change favorites:', error);
    }
  }

  open(id: number): void {
    this.desktop.openFile(id).catch((error: unknown) => {
      log.error('Cannot open file:', error);
    });
  }

  reveal(id: number): void {
    this.desktop.revealFile(id).catch((error: unknown) => {
      log.error('Cannot reveal file:', error);
    });
  }

  /** Starts a native OS drag for `ids` so the user can drop them into another app or web form. */
  dragFiles(ids: readonly number[], primaryId?: number): void {
    if (ids.length === 0) {
      return;
    }
    this.desktop.dragFiles(ids, primaryId).catch((error: unknown) => {
      log.warn('Cannot drag files:', error);
    });
  }

  /** Moves a file that has an identical copy to the Trash; rejects with a readable message. */
  async trash(id: number): Promise<void> {
    try {
      await this.desktop.trashFile(id);
    } catch (error) {
      log.warn('Cannot move file to the Trash:', error);
      throw new Error(ipcErrorMessage(error), { cause: error });
    }
  }

  /** Summarizes what deleting `ids` would affect before showing the confirmation dialog. */
  previewDelete(ids: readonly number[]): Promise<DeletePreview> {
    return this.worker.call('previewDelete', ids);
  }

  /** Moves arbitrary selected files to the Trash / Recycle Bin and removes missing entries. */
  async trashFiles(ids: readonly number[]): Promise<TrashFilesResult> {
    try {
      return await this.desktop.trashFiles(ids);
    } catch (error) {
      log.warn('Cannot move files to the Trash:', error);
      throw new Error(ipcErrorMessage(error), { cause: error });
    }
  }

  /** Opens the native context menu for `ids` and returns the chosen command, if any. */
  async showFileContextMenu(ids: readonly number[]): Promise<FileContextMenuAction | null> {
    try {
      const request = await this.worker.call('fileContextMenu', ids);
      if (request === null) {
        return null;
      }
      return await this.desktop.showFileContextMenu(request);
    } catch (error) {
      log.warn('Cannot open context menu:', error);
      return null;
    }
  }

  private search(request: SearchRequest): void {
    if (this.inFlight) {
      this.queued = request;
      return;
    }
    void this.run(request);
  }

  private async run(request: SearchRequest): Promise<void> {
    this.inFlight = true;
    try {
      const result = await this.worker.call('search', request);
      // A newer query is waiting: this result is already stale.
      if (this.queued === null) {
        const key = JSON.stringify(request);
        const queryChanged = key !== this.lastRequestKey;
        this.apply(result, queryChanged);
        if (queryChanged) {
          this.lastRequestKey = key;
          this.resultsVersion.update((version) => version + 1);
        }
      }
    } catch (error) {
      log.error('Search failed:', error);
    } finally {
      this.inFlight = false;
      const next = this.queued;
      this.queued = null;
      if (next) {
        void this.run(next);
      }
    }
  }

  private resetRangeBase(): void {
    this.rangeBase = null;
    this.lastAddRangeResult = null;
  }

  private apply(result: SearchResult, queryChanged: boolean): void {
    this.searched.set(true);
    const previous = this.result().ids;
    const same = sameIds(previous, result.ids);
    if (queryChanged) {
      this.resetRangeBase();
      this.anchorIndex = null;
      this.focusedIndex.set(-1);
    } else if (!same) {
      this.resetRangeBase();
      if (result.ids.length === 0) {
        this.anchorIndex = null;
        this.focusedIndex.set(-1);
      } else {
        const oldFocused = this.focusedIndex();
        if (oldFocused >= 0) {
          const focusedId = previous[oldFocused];
          const found = focusedId === undefined ? -1 : result.ids.indexOf(focusedId);
          const nextFocused = found >= 0 ? found : Math.min(oldFocused, result.ids.length - 1);
          this.focusedIndex.set(nextFocused);
          const anchorId = this.anchorIndex === null ? undefined : previous[this.anchorIndex];
          const anchorFound = anchorId === undefined ? -1 : result.ids.indexOf(anchorId);
          this.anchorIndex = anchorFound >= 0 ? anchorFound : nextFocused;
        } else {
          this.anchorIndex = null;
        }
      }
    }
    this.result.set(same ? { ...result, ids: previous } : result);

    // Keep only selected files that are still listed.
    const selection = this.selection();
    if (selection.size > 0) {
      const kept = new Set<number>();
      for (const id of result.ids) {
        if (selection.has(id)) {
          kept.add(id);
        }
      }
      if (kept.size !== selection.size) {
        this.selection.set(kept);
      }
    }
  }

  /**
   * Shows the star of the files cached as `favorite`, ahead of the worker's word: it follows once
   * the worker says they changed.
   */
  private showFavorite(ids: readonly number[], favorite: boolean): void {
    let changed = false;
    for (const id of ids) {
      const summary = this.summaries.get(id);
      if (summary !== undefined && summary.favorite !== favorite) {
        this.summaries.set(id, { ...summary, favorite });
        changed = true;
      }
    }
    if (changed) {
      this.summariesVersion.update((version) => version + 1);
    }
  }

  /** Marks cached summaries as outdated (`null`: all of them); they refresh when next visible. */
  private forget(ids: readonly number[] | null): void {
    let changed = false;
    if (ids === null) {
      for (const id of this.summaries.keys()) {
        this.stale.add(id);
        changed = true;
      }
      for (const id of this.requested) {
        this.invalidatedInFlight.add(id);
      }
    } else {
      for (const id of ids) {
        if (this.summaries.has(id)) {
          this.stale.add(id);
          changed = true;
        }
        if (this.requested.has(id)) {
          this.invalidatedInFlight.add(id);
        }
      }
    }
    if (changed) {
      this.staleVersion.update((version) => version + 1);
    }
  }

  private trimCache(): void {
    const excess = this.summaries.size - SUMMARY_CACHE_SIZE;
    if (excess <= 0) {
      return;
    }
    let removed = 0;
    for (const id of this.summaries.keys()) {
      if (removed++ >= excess) {
        break;
      }
      this.summaries.delete(id);
      this.stale.delete(id);
      this.thumbRetries.delete(id);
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
