import { signal } from '@angular/core';
import type { RpcArgs, RpcResult } from '@sg/electron-kit/shared';
import type { DesktopBridge } from '@shared/desktop-api';
import type { LibraryApi, LibraryEvents } from '@shared/worker-api';

type Responder = (...args: never[]) => unknown;

export interface FakeWorkerClientOptions {
  /** Rejects unscripted calls immediately instead of leaving them pending until `reconnect()`. */
  readonly strict?: boolean;
}

function toError(error: unknown): Error {
  if (error instanceof Error) {
    return error;
  }
  if (typeof error === 'object' && error !== null) {
    const record = error as { readonly name?: unknown; readonly message?: unknown };
    if (typeof record.message === 'string') {
      const wrapped = new Error(record.message);
      if (typeof record.name === 'string') {
        wrapped.name = record.name;
      }
      return wrapped;
    }
  }
  return new Error(String(error));
}

/** Stands in for `WorkerClient`: scripted responses, recorded calls, emitted events. */
export class FakeWorkerClient {
  private readonly strict: boolean;
  private readonly connections = signal(1);
  readonly generation = this.connections.asReadonly();
  readonly calls: { readonly method: keyof LibraryApi; readonly args: readonly unknown[] }[] = [];
  private readonly responders = new Map<keyof LibraryApi, Responder>();
  private readonly listeners = new Map<keyof LibraryEvents, Set<(payload: never) => void>>();
  private readonly pending = new Set<(error: Error) => void>();

  constructor(options: FakeWorkerClientOptions = {}) {
    this.strict = options.strict ?? false;
  }

  /** Unscripted methods return a promise that never settles until `reconnect()`, unless `strict` is set. */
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
    let wireArgs: RpcArgs<LibraryApi, K>;
    try {
      wireArgs = structuredClone(args);
    } catch (error: unknown) {
      return Promise.reject(toError(error));
    }
    this.calls.push({ method, args: wireArgs });
    const responder = this.responders.get(method) as
      | ((
          ...a: RpcArgs<LibraryApi, K>
        ) => RpcResult<LibraryApi, K> | Promise<RpcResult<LibraryApi, K>>)
      | undefined;
    if (responder === undefined && this.strict) {
      return Promise.reject(new Error(`Unscripted worker call: ${method}`));
    }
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
        .then(() => responder(...structuredClone(wireArgs)))
        .then(
          (value) => {
            if (!this.pending.delete(fail)) {
              return;
            }
            try {
              resolve(structuredClone(value));
            } catch (error: unknown) {
              reject(toError(error));
            }
          },
          (error: unknown) => {
            if (this.pending.delete(fail)) {
              reject(toError(error));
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

  /** As when the indexer restarts and a new port arrives: rejects in-flight calls first. */
  reconnect(): void {
    const error = new Error('The worker restarted.');
    for (const fail of [...this.pending]) {
      fail(error);
    }
    this.connections.update((count) => count + 1);
  }

  emit<K extends keyof LibraryEvents>(name: K, payload: LibraryEvents[K]): void {
    const wirePayload = structuredClone(payload);
    const set = this.listeners.get(name) as Set<(payload: LibraryEvents[K]) => void> | undefined;
    if (!set) {
      return;
    }
    for (const listener of [...set]) {
      listener(structuredClone(wirePayload));
    }
  }
}

export const fakeDesktop: DesktopBridge = {
  platform: 'darwin',
  requestWorkerPort: () => undefined,
  pickFolder: () => Promise.resolve(null),
  openFile: () => Promise.resolve(),
  revealFile: () => Promise.resolve(),
  trashFile: () => Promise.resolve(),
  trashFiles: () => Promise.resolve({ trashed: [], forgotten: [], skippedOffline: 0, failed: [] }),
  dragFiles: () => Promise.resolve(),
  showFileContextMenu: () => Promise.resolve(null),
  exportTags: () => Promise.resolve(null),
  openTagImport: () => Promise.resolve(null),
  openTagStudioImport: () => Promise.resolve(null),
  chooseCatalog: () => Promise.resolve(null),
  latestFfmpegRelease: () => new Promise<string>(() => undefined),
};

/** Lets pending promise callbacks run. */
export async function settle(): Promise<void> {
  for (let i = 0; i < 5; i++) {
    await Promise.resolve();
  }
}
