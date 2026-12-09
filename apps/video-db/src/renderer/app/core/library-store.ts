import { effect, inject, Injectable, signal, untracked } from '@angular/core';
import type { FileSummary } from '@shared/model';
import { FileActions } from './file-actions';
import { PreferencesStore } from './preferences-store';
import { ResultList } from './result-list';
import { StatusStore } from './status-store';
import { WorkerClient } from './worker-client';

/** The list of files: what is searched for, the results, and the file the keyboard is on. */
@Injectable({ providedIn: 'root' })
export class LibraryStore {
  private readonly worker = inject(WorkerClient);
  private readonly preferences = inject(PreferencesStore);
  private readonly actions = inject(FileActions);
  readonly status = inject(StatusStore).status;

  readonly query = signal('');
  readonly list = new ResultList<FileSummary>((ids) => this.worker.call('getFiles', ids));
  readonly ids = this.list.ids;
  readonly searched = this.list.searched;
  readonly focusedIndex = this.list.focusedIndex;
  readonly focusedId = this.list.focusedId;
  readonly actionError = this.actions.error;
  private readonly active = signal(0);
  /** Parameters of the last search started; `null` while the list needs a refresh. */
  private searchedKey: string | null = null;
  private lastGeneration: number | null = null;

  constructor() {
    effect(() => {
      const query = this.query();
      const sort = this.preferences.sort();
      const generation = this.worker.generation();
      const isActive = this.active() > 0;
      untracked(() => {
        if (this.lastGeneration !== null && generation !== this.lastGeneration) {
          this.list.deferForget(null);
          this.searchedKey = null;
        }
        const params = JSON.stringify({ query, sort, generation });
        if (isActive && this.searchedKey !== params) {
          this.runSearch(query, sort, generation, params);
        }
      });
    });
    this.worker.on('filesChanged', ({ ids }) => {
      this.list.deferForget(ids);
      this.searchedKey = null;
      if (this.active() > 0) {
        this.search();
      }
    });
  }

  /** Marks this list as visible; returns a handle to release when the view leaves. */
  activate(): () => void {
    this.active.update((count) => count + 1);
    let released = false;
    return () => {
      if (!released) {
        released = true;
        this.active.update((count) => count - 1);
      }
    };
  }

  /** Summary for a row, if loaded. Reactive: re-evaluates when summaries arrive. */
  summary(id: number): FileSummary | undefined {
    return this.list.row(id);
  }

  open(id: number): void {
    this.actions.open(id);
  }

  reveal(id: number): void {
    this.actions.reveal(id);
  }

  private search(): void {
    const query = this.query();
    const sort = this.preferences.sort();
    const generation = this.worker.generation();
    if (this.lastGeneration !== null && generation !== this.lastGeneration) {
      this.list.deferForget(null);
      this.searchedKey = null;
    }
    const params = JSON.stringify({ query, sort, generation });
    if (this.searchedKey !== params) {
      this.runSearch(query, sort, generation, params);
    }
  }

  private runSearch(
    query: string,
    sort: ReturnType<PreferencesStore['sort']>,
    generation: number,
    params: string,
  ): void {
    this.lastGeneration = generation;
    this.searchedKey = params;
    const request = { query, sort };
    this.list.search(JSON.stringify(request), () => this.worker.call('search', request));
  }
}
