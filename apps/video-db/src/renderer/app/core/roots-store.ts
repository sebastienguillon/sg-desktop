import { computed, inject, Injectable, resource, signal } from '@angular/core';
import type { LibraryRoot } from '@shared/model';
import { WorkerClient } from './worker-client';

/** The folders the catalog lists; shared across pages and refreshed when roots change. */
@Injectable({ providedIn: 'root' })
export class RootsStore {
  private readonly worker = inject(WorkerClient);
  private readonly revision = signal(0);

  private readonly loaded = resource({
    params: () => ({ connection: this.worker.generation(), revision: this.revision() }),
    loader: () => this.worker.call('listRoots'),
  });

  /** The listed folders; `undefined` until read from the worker. */
  readonly roots = computed<readonly LibraryRoot[] | undefined>(() =>
    this.loaded.hasValue() ? this.loaded.value() : undefined,
  );

  constructor() {
    this.worker.on('rootsChanged', () => {
      this.refresh();
    });
  }

  /** Asks the worker for the folders again (for instance, to check whether a drive returned). */
  refresh(): void {
    this.revision.update((value) => value + 1);
  }
}
