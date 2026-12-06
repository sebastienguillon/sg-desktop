import { effect, inject, Injectable, signal, untracked } from '@angular/core';
import type { LibraryStatus } from '@shared/model';
import { WorkerClient } from './worker-client';

/** What the worker says of the catalogue as a whole: its counts and the scan under way. */
@Injectable({ providedIn: 'root' })
export class StatusStore {
  private readonly worker = inject(WorkerClient);

  readonly status = signal<LibraryStatus | null>(null);

  constructor() {
    effect(() => {
      this.worker.generation();
      untracked(() => {
        void this.worker.call('getStatus').then((status) => {
          this.status.set(status);
        });
      });
    });
    this.worker.on('status', (status) => {
      this.status.set(status);
    });
  }
}
