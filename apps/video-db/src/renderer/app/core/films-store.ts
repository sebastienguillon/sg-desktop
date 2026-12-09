import { effect, inject, Injectable, signal, untracked } from '@angular/core';
import { createLogger } from '@sg/electron-kit/shared';
import type { Credit, TitleFilePatch, TitlePatch, TitleSummary } from '@shared/model';
import { FileActions } from './file-actions';
import { PreferencesStore } from './preferences-store';
import { ResultList } from './result-list';
import { WorkerClient } from './worker-client';

const log = createLogger('films');

/**
 * The list of films: what is searched for, the results, the film the keyboard is on, and the
 * changes the user makes to films. A change is sent to the worker, which says when films changed:
 * the list and the film shown are then read again, so nothing is shown that was not saved.
 */
@Injectable({ providedIn: 'root' })
export class FilmsStore {
  private readonly worker = inject(WorkerClient);
  private readonly preferences = inject(PreferencesStore);
  private readonly actions = inject(FileActions);

  readonly query = signal('');
  readonly list = new ResultList<TitleSummary>((ids) =>
    this.worker.call('getTitles', ids, this.query()),
  );
  readonly ids = this.list.ids;
  readonly searched = this.list.searched;
  readonly focusedId = this.list.focusedId;
  /** Increments when films change: what is shown of one film is to be read again. */
  readonly revision = signal(0);
  /** What the last change failed with; `null` once another one is made. */
  readonly error = signal<string | null>(null);
  private readonly active = signal(0);
  /** Parameters of the last search started; `null` while the list needs a refresh. */
  private searchedKey: string | null = null;
  /** Query, sort and connection last searched, so a change invalidates match snippets. */
  private lastParams: string | null = null;

  constructor() {
    effect(() => {
      const query = this.query();
      const sort = this.preferences.titleSort();
      const generation = this.worker.generation();
      const isActive = this.active() > 0;
      untracked(() => {
        const params = JSON.stringify({ query, sort, generation });
        if (this.lastParams !== null && params !== this.lastParams) {
          // A row says why it matches what is searched for: the rows of another search are outdated.
          this.list.deferForget(null);
          this.searchedKey = null;
        }
        if (isActive && this.searchedKey !== params) {
          this.runSearch(query, sort, params);
        }
      });
    });
    this.worker.on('titlesChanged', ({ ids }) => {
      this.list.deferForget(ids);
      this.revision.update((revision) => revision + 1);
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

  /** The row of a film, if loaded. Reactive: re-evaluates when rows arrive. */
  summary(id: number): TitleSummary | undefined {
    return this.list.row(id);
  }

  /** Shows all the films with the keyboard on film `id`: where a file of it was looked at. */
  show(id: number): void {
    this.query.set('');
    this.list.focusOn(id);
    this.search();
  }

  update(id: number, patch: TitlePatch): Promise<void> {
    return this.attempt(this.worker.call('updateTitle', id, patch));
  }

  setCredits(id: number, credits: readonly Credit[]): Promise<void> {
    return this.attempt(this.worker.call('setCredits', id, credits));
  }

  updateFile(titleId: number, fileId: number, patch: TitleFilePatch): Promise<void> {
    return this.attempt(this.worker.call('updateTitleFile', titleId, fileId, patch));
  }

  /** Gives a file to film `toId`, or to a new film of its own (`null`), and shows that film. */
  async moveFile(fileId: number, fromId: number | null, toId: number | null): Promise<void> {
    const target = await this.attempt(this.worker.call('moveFile', fileId, fromId, toId));
    if (target !== undefined) {
      this.list.focusOn(target);
    }
  }

  async merge(fromId: number, intoId: number): Promise<void> {
    this.list.focusOn(intoId);
    await this.attempt(this.worker.call('mergeTitles', fromId, intoId));
  }

  delete(id: number): Promise<void> {
    return this.attempt(this.worker.call('deleteTitle', id));
  }

  /** Plays the film: its first copy that is on disk, from its first part. */
  async play(id: number): Promise<void> {
    const film = await this.attempt(this.worker.call('getTitle', id));
    const copy = film?.files.find(({ file, extra }) => !extra && file.state !== 'missing');
    if (copy !== undefined) {
      this.actions.open(copy.file.id);
    } else if (film !== undefined) {
      this.error.set('None of the files of this film is on disk.');
    }
  }

  /** Shows the first file of the film in its folder. */
  async reveal(id: number): Promise<void> {
    const film = await this.attempt(this.worker.call('getTitle', id));
    const copy = film?.files.find(({ file }) => file.state !== 'missing');
    if (copy !== undefined) {
      this.actions.reveal(copy.file.id);
    }
  }

  /** Resolves with what `work` does, or with nothing after saying why it failed. */
  private async attempt<T>(work: Promise<T>): Promise<T | undefined> {
    this.error.set(null);
    try {
      return await work;
    } catch (error) {
      log.warn('A change to a film failed:', error);
      this.error.set(error instanceof Error ? error.message : String(error));
      return undefined;
    }
  }

  private search(): void {
    const query = this.query();
    const sort = this.preferences.titleSort();
    const params = JSON.stringify({ query, sort, generation: this.worker.generation() });
    if (this.lastParams !== null && params !== this.lastParams) {
      this.list.deferForget(null);
      this.searchedKey = null;
    }
    if (this.searchedKey !== params) {
      this.runSearch(query, sort, params);
    }
  }

  private runSearch(
    query: string,
    sort: ReturnType<PreferencesStore['titleSort']>,
    params: string,
  ): void {
    this.lastParams = params;
    this.searchedKey = params;
    const request = { query, sort };
    this.list.search(JSON.stringify(request), () => this.worker.call('searchTitles', request));
  }
}
