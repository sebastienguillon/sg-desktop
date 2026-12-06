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

  constructor() {
    effect(() => {
      this.query();
      this.preferences.sort();
      this.worker.generation();
      untracked(() => {
        this.search();
      });
    });
    this.worker.on('filesChanged', ({ ids }) => {
      this.list.forget(ids);
      this.search();
    });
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
    const request = { query: this.query(), sort: this.preferences.sort() };
    this.list.search(JSON.stringify(request), () => this.worker.call('search', request));
  }
}
