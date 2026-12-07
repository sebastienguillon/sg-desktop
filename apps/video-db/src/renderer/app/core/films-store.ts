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

  constructor() {
    effect(() => {
      this.query();
      this.preferences.titleSort();
      this.worker.generation();
      untracked(() => {
        // A row says why it matches what is searched for: the rows of another search are outdated.
        this.list.forget(null);
        this.search();
      });
    });
    this.worker.on('titlesChanged', ({ ids }) => {
      this.list.forget(ids);
      this.revision.update((revision) => revision + 1);
      this.search();
    });
  }

  /** The row of a film, if loaded. Reactive: re-evaluates when rows arrive. */
  summary(id: number): TitleSummary | undefined {
    return this.list.row(id);
  }

  /** Shows all the films with the keyboard on film `id`: where a file of it was looked at. */
  show(id: number): void {
    this.query.set('');
    this.list.focusOn(id);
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
    const request = { query: this.query(), sort: this.preferences.titleSort() };
    this.list.search(JSON.stringify(request), () => this.worker.call('searchTitles', request));
  }
}
