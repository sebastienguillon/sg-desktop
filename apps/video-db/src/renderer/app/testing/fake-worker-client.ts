import { signal } from '@angular/core';
import type { RpcArgs, RpcResult } from '@sg/electron-kit/shared';
import type { DesktopBridge } from '@shared/desktop-api';
import type { LibraryApi, LibraryEvents } from '@shared/worker-api';

type Responder = (...args: never[]) => unknown;

/** Stands in for `WorkerClient`: scripted responses, recorded calls, emitted events. */
export class FakeWorkerClient {
  private readonly connections = signal(1);
  readonly generation = this.connections.asReadonly();
  readonly calls: { readonly method: keyof LibraryApi; readonly args: readonly unknown[] }[] = [];
  private readonly responders = new Map<keyof LibraryApi, Responder>();
  private readonly listeners = new Map<keyof LibraryEvents, Set<(payload: never) => void>>();
  private readonly pending = new Set<(error: Error) => void>();

  /** Unscripted methods return a promise that never settles until `reconnect()`. */
  respond<K extends keyof LibraryApi>(
    method: K,
    responder: (
      ...args: RpcArgs<LibraryApi, K>
    ) => RpcResult<LibraryApi, K> | Promise<RpcResult<LibraryApi, K>>,
  ): void {
    this.responders.set(method, responder);
  }

  call<K extends keyof LibraryApi>(
    method: K,
    ...args: RpcArgs<LibraryApi, K>
  ): Promise<RpcResult<LibraryApi, K>> {
    this.calls.push({ method, args });
    const responder = this.responders.get(method) as
      | ((
          ...a: RpcArgs<LibraryApi, K>
        ) => RpcResult<LibraryApi, K> | Promise<RpcResult<LibraryApi, K>>)
      | undefined;
    return new Promise<RpcResult<LibraryApi, K>>((resolve, reject) => {
      const fail = (error: Error): void => {
        this.pending.delete(fail);
        reject(error);
      };
      this.pending.add(fail);
      if (responder === undefined) {
        return;
      }
      Promise.resolve()
        .then(() => responder(...args))
        .then(
          (value) => {
            if (this.pending.delete(fail)) {
              resolve(value);
            }
          },
          (error: unknown) => {
            if (this.pending.delete(fail)) {
              reject(error instanceof Error ? error : new Error(String(error)));
            }
          },
        );
    });
  }

  callsTo(method: keyof LibraryApi): readonly (readonly unknown[])[] {
    return this.calls.filter((call) => call.method === method).map((call) => call.args);
  }

  on<K extends keyof LibraryEvents>(
    name: K,
    listener: (payload: LibraryEvents[K]) => void,
  ): () => void {
    let set = this.listeners.get(name);
    if (!set) {
      set = new Set();
      this.listeners.set(name, set);
    }
    set.add(listener);
    return () => set.delete(listener);
  }

  /** As when the worker restarts and a new port arrives: rejects in-flight calls first. */
  reconnect(): void {
    const error = new Error('The catalog process restarted.');
    for (const fail of [...this.pending]) {
      fail(error);
    }
    this.connections.update((count) => count + 1);
  }

  emit<K extends keyof LibraryEvents>(name: K, payload: LibraryEvents[K]): void {
    const set = this.listeners.get(name) as Set<(payload: LibraryEvents[K]) => void> | undefined;
    set?.forEach((listener) => {
      listener(payload);
    });
  }
}

export const fakeDesktop: DesktopBridge = {
  platform: 'darwin',
  requestWorkerPort: () => undefined,
  pickFolder: () => Promise.resolve(null),
  openFile: () => Promise.resolve(),
  revealFile: () => Promise.resolve(),
  exportCatalog: () => Promise.resolve(null),
  lookupKeyStatus: () => Promise.resolve({ kept: 'none' }),
  setLookupKey: () => Promise.resolve({ kept: 'none' }),
};

/** Lets pending promise callbacks run. */
export async function settle(): Promise<void> {
  for (let i = 0; i < 5; i++) {
    await Promise.resolve();
  }
}
