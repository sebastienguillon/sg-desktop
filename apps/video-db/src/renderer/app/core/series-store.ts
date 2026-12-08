import { effect, inject, Injectable, signal, untracked } from '@angular/core';
import { createLogger } from '@sg/electron-kit/shared';
import type {
  EpisodePatch,
  ShowSummary,
  TitleFilePatch,
  TitlePatch,
  TitleSortOrder,
} from '@shared/model';
import { FileActions } from './file-actions';
import { ResultList } from './result-list';
import { WorkerClient } from './worker-client';

const log = createLogger('series');

/** Shows are listed by name. */
const SORT: TitleSortOrder = { field: 'name', direction: 'asc' };

/**
 * The list of shows: what is searched for, the results, the show the keyboard is on, and the
 * changes the user makes to shows and episodes. As with films, a change is sent to the worker,
 * which says when titles changed: the list and the show shown are then read again.
 */
@Injectable({ providedIn: 'root' })
export class SeriesStore {
  private readonly worker = inject(WorkerClient);
  private readonly actions = inject(FileActions);

  readonly query = signal('');
  readonly list = new ResultList<ShowSummary>((ids) =>
    this.worker.call('getShows', ids, this.query()),
  );
  readonly ids = this.list.ids;
  readonly searched = this.list.searched;
  readonly focusedId = this.list.focusedId;
  /** Increments when titles change: what is shown of one show is to be read again. */
  readonly revision = signal(0);
  /** What the last change failed with; `null` once another one is made. */
  readonly error = signal<string | null>(null);

  constructor() {
    effect(() => {
      this.query();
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

  /** The row of a show, if loaded. Reactive: re-evaluates when rows arrive. */
  summary(id: number): ShowSummary | undefined {
    return this.list.row(id);
  }

  /** Shows all the shows with the keyboard on show `id`: where a file of it was looked at. */
  show(id: number): void {
    this.query.set('');
    this.list.focusOn(id);
  }

  /** The name, year, rating, note or status of a show. */
  update(id: number, patch: TitlePatch): Promise<void> {
    return this.attempt(this.worker.call('updateTitle', id, patch));
  }

  updateEpisode(id: number, patch: EpisodePatch): Promise<void> {
    return this.attempt(this.worker.call('updateEpisode', id, patch));
  }

  setSeen(ids: readonly number[], seen: boolean): Promise<void> {
    return this.attempt(this.worker.call('setEpisodesSeen', ids, seen));
  }

  updateFile(titleId: number, fileId: number, patch: TitleFilePatch): Promise<void> {
    return this.attempt(this.worker.call('updateTitleFile', titleId, fileId, patch));
  }

  /** Makes an episode of its own, in the same show, of a file of an episode. */
  async ownEpisode(fileId: number, episodeId: number): Promise<void> {
    await this.attempt(this.worker.call('moveFile', fileId, episodeId, null));
  }

  /** Gives episodes to show `to`, or to a new show of that name, and shows it. */
  async moveEpisodes(ids: readonly number[], to: number | string): Promise<void> {
    const target = await this.attempt(this.worker.call('moveEpisodes', ids, to));
    if (target !== undefined) {
      this.list.focusOn(target);
    }
  }

  /** Takes a show and its episodes, or one episode, out of the catalog. */
  delete(id: number): Promise<void> {
    return this.attempt(this.worker.call('deleteTitle', id));
  }

  /** Plays the first episode not seen yet, else the first one, from its first copy on disk. */
  async play(id: number): Promise<void> {
    const show = await this.attempt(this.worker.call('getShow', id));
    if (show === undefined || show === null) {
      return;
    }
    const playable = show.episodes.filter((episode) => episode.availability === 'present');
    const episode = playable.find((each) => !each.seen) ?? playable[0];
    const copy = episode?.files.find(({ file, extra }) => !extra && file.state !== 'missing');
    if (copy === undefined) {
      this.error.set('None of the files of this show is on disk.');
      return;
    }
    this.actions.open(copy.file.id);
  }

  /** Shows a file of the show in its folder. */
  async reveal(id: number): Promise<void> {
    const show = await this.attempt(this.worker.call('getShow', id));
    const copy = show?.episodes
      .flatMap((episode) => episode.files)
      .find(({ file }) => file.state !== 'missing');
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
      log.warn('A change to a show failed:', error);
      this.error.set(error instanceof Error ? error.message : String(error));
      return undefined;
    }
  }

  private search(): void {
    const request = { query: this.query(), sort: SORT };
    this.list.search(JSON.stringify(request), () => this.worker.call('searchShows', request));
  }
}
