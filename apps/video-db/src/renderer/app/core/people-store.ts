import { effect, inject, Injectable, signal, untracked } from '@angular/core';
import { createLogger } from '@sg/electron-kit/shared';
import type { PersonPatch, PersonSummary } from '@shared/model';
import { ResultList } from './result-list';
import { WorkerClient } from './worker-client';

const log = createLogger('people');

/**
 * The list of people: what is searched for, the results, the person the keyboard is on, and the
 * changes the user makes to people. As with films, a change is sent to the worker, which says that
 * titles changed: the list and the person shown are then read again.
 */
@Injectable({ providedIn: 'root' })
export class PeopleStore {
  private readonly worker = inject(WorkerClient);

  readonly query = signal('');
  readonly list = new ResultList<PersonSummary>((ids) => this.worker.call('getPeople', ids));
  readonly ids = this.list.ids;
  readonly searched = this.list.searched;
  readonly focusedId = this.list.focusedId;
  /** Increments when titles change, and so their credits: the person shown is to be read again. */
  readonly revision = signal(0);
  /** What the last change failed with; `null` once another one is made. */
  readonly error = signal<string | null>(null);

  constructor() {
    effect(() => {
      this.query();
      this.worker.generation();
      untracked(() => {
        this.search();
      });
    });
    this.worker.on('titlesChanged', () => {
      // Which people a change of titles touched is not said: all of them are read again.
      this.list.forget(null);
      this.revision.update((revision) => revision + 1);
      this.search();
    });
  }

  /** The row of a person, if loaded. Reactive: re-evaluates when rows arrive. */
  summary(id: number): PersonSummary | undefined {
    return this.list.row(id);
  }

  /** Shows all the people with the keyboard on person `id`. */
  show(id: number): void {
    this.query.set('');
    this.list.focusOn(id);
  }

  update(id: number, patch: PersonPatch): Promise<void> {
    return this.attempt(this.worker.call('updatePerson', id, patch));
  }

  /** Makes `fromId` one with `intoId`, which stays, and shows it. */
  async merge(fromId: number, intoId: number): Promise<void> {
    this.list.focusOn(intoId);
    await this.attempt(this.worker.call('mergePeople', fromId, intoId));
  }

  /** Resolves with what `work` does, or with nothing after saying why it failed. */
  private async attempt<T>(work: Promise<T>): Promise<T | undefined> {
    this.error.set(null);
    try {
      return await work;
    } catch (error) {
      log.warn('A change to a person failed:', error);
      this.error.set(error instanceof Error ? error.message : String(error));
      return undefined;
    }
  }

  private search(): void {
    const query = this.query();
    this.list.search(query, () => this.worker.call('searchPeople', query));
  }
}
