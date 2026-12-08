import type { UtilityProcess, WebContents } from 'electron';
import { MessageChannelMain, utilityProcess } from 'electron';
import { createLogger } from '../shared/log';
import type { ApiShape, Channel, RpcArgs, RpcResult } from '../shared/rpc';
import { isRpcMessage, RpcClient } from '../shared/rpc';

const log = createLogger('worker-host');

const DEFAULT_BASE_RESTART_DELAY_MS = 1_000;
const DEFAULT_MAX_RESTART_DELAY_MS = 16_000;
const DEFAULT_MAX_RESTARTS = 5;
const DEFAULT_STABLE_UPTIME_MS = 30_000;
const DEFAULT_SHUTDOWN_TIMEOUT_MS = 3_000;
const DEFAULT_KILL_TIMEOUT_MS = 2_000;

/** Minimum API a hosted worker must serve to the main process so `WorkerHost` can shut it down. */
export interface ShutdownApi {
  readonly shutdown: () => void | Promise<void>;
}

export interface WorkerHostOptions {
  /** Path to the compiled worker entry script (`worker.js`). */
  readonly entry: string;
  /** Command-line arguments passed to `utilityProcess.fork`. */
  readonly args: readonly string[];
  /** Process name shown in OS task managers (`utilityProcess.fork` `serviceName`). */
  readonly serviceName: string;
  /** Main → worker control message sent alongside a renderer's `MessagePortMain`. */
  readonly rendererPortMessage: string;
  /** Main → renderer IPC channel used to transfer the renderer's `MessagePortMain`. */
  readonly portChannel: string;
  /**
   * Optional main → renderer IPC channel sent when the worker exits, so connected renderers reject
   * in-flight RPCs immediately instead of waiting for a restart.
   */
  readonly disconnectChannel?: string;
  /** Human-readable noun for logs and error messages (e.g. `'indexer'` or `'worker'`). Defaults to `'worker'`. */
  readonly label?: string;
  /**
   * Exit code meaning the database was created by a newer version of the app: the worker is not
   * restarted and `onNewerSchema` is called once.
   */
  readonly newerSchemaExitCode: number;
  /** Called once when the worker exits with `newerSchemaExitCode`. */
  readonly onNewerSchema: () => void;
  /**
   * Called whenever a worker starts (on launch and after every crash restart), before renderer
   * ports are connected. May return a promise: windows connect once it settles.
   */
  readonly onStart?: () => void | Promise<void>;
  /** Called once if the worker exceeds `maxRestarts` rapid crashes and restarts stop. */
  readonly onRestartLimit?: (consecutiveCrashes: number) => void;
  /** Initial restart delay in milliseconds; doubles on each consecutive crash. Default: `1_000`. */
  readonly baseRestartDelayMs?: number;
  /** Cap on exponential restart backoff in milliseconds. Default: `16_000`. */
  readonly maxRestartDelayMs?: number;
  /** Maximum consecutive rapid restarts before giving up. Default: `5`. */
  readonly maxRestarts?: number;
  /** Uptime in milliseconds considered healthy enough to reset the crash counter. Default: `30_000`. */
  readonly stableUptimeMs?: number;
  /** How long `stop()` waits for `shutdown` RPC before calling `child.kill()`. Default: `3_000`. */
  readonly shutdownTimeoutMs?: number;
  /** How long `stop()` waits for the child to exit after `child.kill()`. Default: `2_000`. */
  readonly killTimeoutMs?: number;
}

/**
 * Runs a worker in an Electron utility process, restarts it with bounded exponential backoff if it
 * crashes, and gives every window a direct `MessagePort` to it (so heavy traffic bypasses the main
 * process). A worker that exits with `newerSchemaExitCode` is not restarted.
 */
export class WorkerHost<Api extends ApiShape<Api> & ShutdownApi> {
  private readonly options: WorkerHostOptions;
  private readonly label: string;
  private readonly baseRestartDelayMs: number;
  private readonly maxRestartDelayMs: number;
  private readonly maxRestarts: number;
  private readonly stableUptimeMs: number;
  private readonly shutdownTimeoutMs: number;
  private readonly killTimeoutMs: number;
  private readonly windows = new Set<WebContents>();
  private child: UtilityProcess | null = null;
  private client: RpcClient<Api> | null = null;
  private startReady = false;
  private stopping = false;
  private consecutiveCrashes = 0;
  private restartTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(options: WorkerHostOptions) {
    this.options = options;
    this.label = options.label ?? 'worker';
    this.baseRestartDelayMs = options.baseRestartDelayMs ?? DEFAULT_BASE_RESTART_DELAY_MS;
    this.maxRestartDelayMs = options.maxRestartDelayMs ?? DEFAULT_MAX_RESTART_DELAY_MS;
    this.maxRestarts = options.maxRestarts ?? DEFAULT_MAX_RESTARTS;
    this.stableUptimeMs = options.stableUptimeMs ?? DEFAULT_STABLE_UPTIME_MS;
    this.shutdownTimeoutMs = options.shutdownTimeoutMs ?? DEFAULT_SHUTDOWN_TIMEOUT_MS;
    this.killTimeoutMs = options.killTimeoutMs ?? DEFAULT_KILL_TIMEOUT_MS;
  }

  start(): void {
    if (this.stopping || this.child !== null) {
      return;
    }
    this.clearRestartTimer();
    const launchedAt = Date.now();
    const child = utilityProcess.fork(this.options.entry, [...this.options.args], {
      serviceName: this.options.serviceName,
      stdio: 'inherit',
    });
    const client = new RpcClient<Api>(channelFor(child));
    this.child = child;
    this.client = client;
    this.startReady = false;

    child.once('exit', (code) => {
      client.dispose(`The ${this.label} process exited`);
      if (this.child === child) {
        this.child = null;
        this.client = null;
        this.startReady = false;
      }
      this.notifyDisconnected();
      if (this.stopping) {
        return;
      }
      if (code === this.options.newerSchemaExitCode) {
        log.error(`The ${this.label} cannot open data made by a newer version; not restarting.`);
        this.options.onNewerSchema();
        return;
      }
      if (Date.now() - launchedAt >= this.stableUptimeMs) {
        this.consecutiveCrashes = 0;
      }
      this.consecutiveCrashes += 1;
      if (this.consecutiveCrashes > this.maxRestarts) {
        log.error(
          `The ${this.label} exited with code ${code} (${this.consecutiveCrashes} consecutive crashes); giving up.`,
        );
        this.options.onRestartLimit?.(this.consecutiveCrashes);
        return;
      }
      const delay = Math.min(
        this.baseRestartDelayMs * 2 ** (this.consecutiveCrashes - 1),
        this.maxRestartDelayMs,
      );
      log.error(`The ${this.label} exited with code ${code}; restarting in ${delay} ms.`);
      this.restartTimer = setTimeout(() => {
        this.restartTimer = null;
        if (!this.stopping) {
          this.start();
        }
      }, delay);
    });

    const finishStart = (): void => {
      if (this.child !== child || this.stopping) {
        return;
      }
      this.startReady = true;
      for (const webContents of [...this.windows]) {
        this.attachWindow(child, webContents);
      }
    };

    let hookResult: void | Promise<void>;
    try {
      hookResult = this.options.onStart?.();
    } catch (error) {
      log.warn(`The ${this.label} startup hook failed:`, error);
      hookResult = undefined;
    }

    if (isPromiseLike(hookResult)) {
      void hookResult.then(
        () => {
          finishStart();
        },
        (error: unknown) => {
          log.warn(`The ${this.label} startup hook failed:`, error);
          finishStart();
        },
      );
    } else {
      finishStart();
    }
  }

  /** Hands `webContents` a fresh `MessagePort` to the worker once startup is ready. */
  connect(webContents: WebContents): void {
    if (webContents.isDestroyed()) {
      return;
    }
    if (!this.windows.has(webContents)) {
      this.windows.add(webContents);
      webContents.once('destroyed', () => this.windows.delete(webContents));
    }
    if (this.child === null || !this.startReady) {
      return;
    }
    this.attachWindow(this.child, webContents);
  }

  call<K extends keyof Api & string>(
    method: K,
    ...args: RpcArgs<Api, K>
  ): Promise<RpcResult<Api, K>> {
    if (this.client === null) {
      return Promise.reject(new Error(`The ${this.label} is not running`));
    }
    return this.client.call(method, ...args);
  }

  /** Cancels any pending restart, asks the worker to close cleanly, then waits for it to exit. */
  async stop(): Promise<void> {
    this.stopping = true;
    this.clearRestartTimer();
    const { child, client } = this;
    if (child === null || client === null) {
      return;
    }
    const exitPromise = new Promise<void>((resolve) => {
      child.once('exit', () => {
        resolve();
      });
    });
    await raceTimeout(
      Promise.race([requestShutdown(client).catch(() => undefined), exitPromise]),
      this.shutdownTimeoutMs,
    );
    if (this.child === child) {
      child.kill();
      await raceTimeout(exitPromise, this.killTimeoutMs);
    }
  }

  /**
   * Synchronous best-effort shutdown for Windows `session-end`, where the app exits as soon as the
   * listener returns: cancels pending restarts and asks the worker to close its database at once.
   */
  stopNow(): void {
    this.stopping = true;
    this.clearRestartTimer();
    if (this.client !== null) {
      void requestShutdown(this.client).catch(() => undefined);
    }
  }

  private attachWindow(child: UtilityProcess, webContents: WebContents): void {
    if (webContents.isDestroyed()) {
      this.windows.delete(webContents);
      return;
    }
    const { port1, port2 } = new MessageChannelMain();
    child.postMessage(this.options.rendererPortMessage, [port1]);
    webContents.postMessage(this.options.portChannel, null, [port2]);
  }

  private notifyDisconnected(): void {
    const channel = this.options.disconnectChannel;
    if (channel === undefined) {
      return;
    }
    for (const webContents of [...this.windows]) {
      if (webContents.isDestroyed()) {
        this.windows.delete(webContents);
      } else {
        webContents.send(channel);
      }
    }
  }

  private clearRestartTimer(): void {
    if (this.restartTimer !== null) {
      clearTimeout(this.restartTimer);
      this.restartTimer = null;
    }
  }
}

function requestShutdown<Api extends ApiShape<Api> & ShutdownApi>(
  client: RpcClient<Api>,
): Promise<void> {
  const shutdownClient = client as unknown as RpcClient<ShutdownApi>;
  return shutdownClient.call('shutdown');
}

function isPromiseLike(value: unknown): value is PromiseLike<unknown> {
  return (
    typeof value === 'object' &&
    value !== null &&
    'then' in value &&
    typeof (value as { readonly then: unknown }).then === 'function'
  );
}

function raceTimeout(promise: Promise<unknown>, ms: number): Promise<void> {
  return new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, ms);
    void promise.finally(() => {
      clearTimeout(timer);
      resolve();
    });
  });
}

function channelFor(child: UtilityProcess): Channel {
  return {
    send: (message) => {
      child.postMessage(message);
    },
    listen: (handler) => {
      const listener = (message: unknown): void => {
        if (isRpcMessage(message)) {
          handler(message);
        }
      };
      child.on('message', listener);
      return () => child.off('message', listener);
    },
  };
}
