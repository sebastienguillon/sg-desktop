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
  private readonly active = signal(0);
  /** Parameters of the last search started; `null` while the list needs a refresh. */
  private searchedKey: string | null = null;
  private lastGeneration: number | null = null;

  constructor() {
    effect(() => {
      const query = this.query();
      const generation = this.worker.generation();
      const isActive = this.active() > 0;
      untracked(() => {
        if (this.lastGeneration !== null && generation !== this.lastGeneration) {
          this.list.deferForget(null);
          this.searchedKey = null;
        }
        const params = JSON.stringify({ query, generation });
        if (isActive && this.searchedKey !== params) {
          this.runSearch(query, generation, params);
        }
      });
    });
    this.worker.on('titlesChanged', () => {
      // Which people a change of titles touched is not said: all of them are read again.
      this.list.deferForget(null);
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

  /** The row of a person, if loaded. Reactive: re-evaluates when rows arrive. */
  summary(id: number): PersonSummary | undefined {
    return this.list.row(id);
  }

  /** Shows all the people with the keyboard on person `id`. */
  show(id: number): void {
    this.query.set('');
    this.list.focusOn(id);
    this.search();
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
    const generation = this.worker.generation();
    if (this.lastGeneration !== null && generation !== this.lastGeneration) {
      this.list.deferForget(null);
      this.searchedKey = null;
    }
    const params = JSON.stringify({ query, generation });
    if (this.searchedKey !== params) {
      this.runSearch(query, generation, params);
    }
  }

  private runSearch(query: string, generation: number, params: string): void {
    this.lastGeneration = generation;
    this.searchedKey = params;
    this.list.search(query, () => this.worker.call('searchPeople', query));
  }
}
