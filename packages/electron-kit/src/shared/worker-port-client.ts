/**
 * Framework-free renderer-side RPC client over a `MessagePort` transferred via `window.postMessage`.
 * Survives worker restarts by replacing the underlying `RpcClient` whenever a fresh port arrives,
 * and rejects in-flight calls promptly when a disconnect notice arrives.
 */
import type { ApiShape, Channel, RpcArgs, RpcResult } from './rpc';
import { isRpcMessage, RpcClient } from './rpc';

/** Minimal `MessagePort` surface needed by `WorkerPortClient` (avoids a DOM lib dependency in Node). */
export interface WorkerMessagePort {
  readonly postMessage: (message: unknown) => void;
  readonly start: () => void;
  readonly close: () => void;
  readonly addEventListener: (
    type: 'message',
    listener: (event: { readonly data: unknown }) => void,
  ) => void;
  readonly removeEventListener: (
    type: 'message',
    listener: (event: { readonly data: unknown }) => void,
  ) => void;
}

/** Minimal `MessageEvent` surface delivered on `window`. */
export interface WorkerWindowMessageEvent {
  readonly source: unknown;
  readonly data: unknown;
  readonly ports: readonly WorkerMessagePort[];
}

/** Minimal `Window` surface needed by `WorkerPortClient`. */
export interface WorkerMessageTarget {
  readonly addEventListener: (
    type: 'message',
    listener: (event: WorkerWindowMessageEvent) => void,
  ) => void;
  readonly removeEventListener: (
    type: 'message',
    listener: (event: WorkerWindowMessageEvent) => void,
  ) => void;
}

export interface WorkerPortClientOptions {
  /** The window receiving `window.postMessage` from preload; `null` outside a browser view. */
  readonly view: WorkerMessageTarget | null;
  /** `window.postMessage` payload identifying a transferred worker `MessagePort`. */
  readonly portMessage: string;
  /** Optional `window.postMessage` payload announcing that the worker process exited. */
  readonly disconnectMessage?: string;
  /** Human-readable noun for error messages (e.g. `'indexer'` or `'worker'`). Defaults to `'worker'`. */
  readonly label?: string;
  /** Optional default RPC timeout in milliseconds applied to `call()` requests. */
  readonly defaultTimeoutMs?: number;
  /** Asks the main process (via preload) to send a `MessagePort` to this window. */
  readonly requestPort: () => void;
  /** Called whenever a worker `MessagePort` attaches (initial connection and every reconnect). */
  readonly onConnect?: () => void;
  /** Called when an active worker connection is dropped by a disconnect notice. */
  readonly onDisconnect?: () => void;
}

type ConnectionState = 'connecting' | 'connected' | 'disconnected' | 'disposed';

/**
 * Talks to a utility-process worker over a `MessagePort` handed to the window by the main process.
 * Event subscriptions persist across reconnections.
 */
export class WorkerPortClient<
  Api extends ApiShape<Api>,
  Events extends object = Record<string, never>,
> {
  private readonly options: WorkerPortClientOptions;
  private readonly label: string;
  private readonly listeners = new Map<string, Set<(payload: unknown) => void>>();
  private readonly onWindowMessage: (event: WorkerWindowMessageEvent) => void;
  private firstConnection: PromiseWithResolvers<RpcClient<Api, Events>> | null = null;
  private client: RpcClient<Api, Events> | null = null;
  private port: WorkerMessagePort | null = null;
  private state: ConnectionState = 'connecting';

  constructor(options: WorkerPortClientOptions) {
    this.options = options;
    this.label = options.label ?? 'worker';
    this.onWindowMessage = (event) => {
      if (event.source !== options.view) {
        return;
      }
      if (event.data === options.portMessage) {
        const [port] = event.ports;
        if (port !== undefined) {
          this.attach(port);
        }
        return;
      }
      if (options.disconnectMessage !== undefined && event.data === options.disconnectMessage) {
        this.handleDisconnect();
      }
    };
    options.view?.addEventListener('message', this.onWindowMessage);
    options.requestPort();
  }

  call<K extends keyof Api & string>(
    method: K,
    ...args: RpcArgs<Api, K>
  ): Promise<RpcResult<Api, K>> {
    if (this.client !== null) {
      return this.client.call(method, ...args);
    }
    return this.waitAndCall(undefined, method, args);
  }

  /** Like `call()`, rejecting if no response arrives within `timeoutMs` milliseconds. */
  callWithTimeout<K extends keyof Api & string>(
    timeoutMs: number,
    method: K,
    ...args: RpcArgs<Api, K>
  ): Promise<RpcResult<Api, K>> {
    if (this.client !== null) {
      return this.client.callWithTimeout(timeoutMs, method, ...args);
    }
    return this.waitAndCall(timeoutMs, method, args);
  }

  /** Subscribes to a worker event, across reconnections. Returns the unsubscribe function. */
  on<K extends keyof Events & string>(name: K, listener: (payload: Events[K]) => void): () => void {
    let set = this.listeners.get(name);
    if (!set) {
      set = new Set();
      this.listeners.set(name, set);
    }
    const untyped = listener as (payload: unknown) => void;
    set.add(untyped);
    return () => set.delete(untyped);
  }

  /** Removes the window listener, closes the active port, and rejects pending calls. */
  dispose(): void {
    if (this.state === 'disposed') {
      return;
    }
    this.state = 'disposed';
    this.options.view?.removeEventListener('message', this.onWindowMessage);
    this.client?.dispose(`The ${this.label} client was closed`);
    this.port?.close();
    this.client = null;
    this.port = null;
    this.firstConnection?.reject(new Error(`The ${this.label} client was closed`));
    this.firstConnection = null;
    this.listeners.clear();
  }

  private async waitAndCall<K extends keyof Api & string>(
    timeoutMs: number | undefined,
    method: K,
    args: RpcArgs<Api, K>,
  ): Promise<RpcResult<Api, K>> {
    if (this.state === 'disposed') {
      throw new Error(`The ${this.label} client was closed`);
    }
    if (this.state === 'disconnected') {
      throw new Error(`The ${this.label} is not running`);
    }
    this.firstConnection ??= Promise.withResolvers<RpcClient<Api, Events>>();
    const client = await this.firstConnection.promise;
    return timeoutMs !== undefined
      ? client.callWithTimeout(timeoutMs, method, ...args)
      : client.call(method, ...args);
  }

  private attach(port: WorkerMessagePort): void {
    if (this.state === 'disposed') {
      port.close();
      return;
    }
    this.client?.dispose(`The ${this.label} connection was replaced`);
    this.port?.close();
    const rpcOptions =
      this.options.defaultTimeoutMs !== undefined
        ? { defaultTimeoutMs: this.options.defaultTimeoutMs }
        : undefined;
    const client = new RpcClient<Api, Events>(portChannel(port), rpcOptions);
    client.onAny((name, payload) => {
      this.listeners.get(name)?.forEach((listener) => {
        listener(payload);
      });
    });
    port.start();
    this.port = port;
    this.client = client;
    this.state = 'connected';
    this.firstConnection?.resolve(client);
    this.firstConnection = null;
    this.options.onConnect?.();
  }

  private handleDisconnect(): void {
    if (this.state !== 'connected') {
      return;
    }
    this.client?.dispose(`The ${this.label} process exited`);
    this.port?.close();
    this.client = null;
    this.port = null;
    this.state = 'disconnected';
    this.options.onDisconnect?.();
  }
}

function portChannel(port: WorkerMessagePort): Channel {
  return {
    send: (message) => {
      port.postMessage(message);
    },
    listen: (handler) => {
      const listener = (event: { readonly data: unknown }): void => {
        if (isRpcMessage(event.data)) {
          handler(event.data);
        }
      };
      port.addEventListener('message', listener);
      return () => {
        port.removeEventListener('message', listener);
      };
    },
  };
}
