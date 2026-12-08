import { DestroyRef, DOCUMENT, inject, Injectable, signal } from '@angular/core';
import type { RpcArgs, RpcResult } from '@sg/electron-kit/shared';
import { WorkerPortClient } from '@sg/electron-kit/shared';
import { WORKER_DISCONNECTED_MESSAGE, WORKER_PORT_MESSAGE } from '@shared/desktop-api';
import type { LibraryApi, LibraryEvents } from '@shared/worker-api';
import { DESKTOP } from './desktop';

/**
 * Talks to the indexer worker over a MessagePort that the main process hands to this window.
 * If the indexer restarts, a new port arrives: calls resume on it and `generation` increments so
 * that state derived from the worker can be reloaded.
 */
@Injectable({ providedIn: 'root' })
export class WorkerClient {
  private readonly desktop = inject(DESKTOP);
  private readonly view = inject(DOCUMENT).defaultView;
  private readonly destroyRef = inject(DestroyRef);
  private readonly connections = signal(0);
  private readonly client: WorkerPortClient<LibraryApi, LibraryEvents>;

  /** Increments on every (re)connection to the indexer. */
  readonly generation = this.connections.asReadonly();

  constructor() {
    this.client = new WorkerPortClient<LibraryApi, LibraryEvents>({
      view: this.view,
      portMessage: WORKER_PORT_MESSAGE,
      disconnectMessage: WORKER_DISCONNECTED_MESSAGE,
      label: 'indexer',
      requestPort: () => {
        this.desktop.requestWorkerPort();
      },
      onConnect: () => {
        this.connections.update((count) => count + 1);
      },
    });
    this.destroyRef.onDestroy(() => {
      this.client.dispose();
    });
  }

  call<K extends keyof LibraryApi>(
    method: K,
    ...args: RpcArgs<LibraryApi, K>
  ): Promise<RpcResult<LibraryApi, K>> {
    return this.client.call(method, ...args);
  }

  /** Subscribes to an indexer event, across reconnections. Returns the unsubscribe function. */
  on<K extends keyof LibraryEvents>(
    name: K,
    listener: (payload: LibraryEvents[K]) => void,
  ): () => void {
    return this.client.on(name, listener);
  }
}
