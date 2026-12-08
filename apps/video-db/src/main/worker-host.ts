import { IpcChannel } from '@shared/desktop-api';
import { createLogger } from '@sg/electron-kit/shared';
import { WORKER_SERVICE_NAME } from '@shared/product';
import type { Channel, RpcArgs, RpcResult } from '@shared/rpc';
import { isRpcMessage, RpcClient } from '@shared/rpc';
import type { WorkerHostApi } from '@shared/worker-api';
import { NEWER_CATALOG_EXIT_CODE, RENDERER_PORT_MESSAGE } from '@shared/worker-api';
import type { UtilityProcess, WebContents } from 'electron';
import { MessageChannelMain, utilityProcess } from 'electron';

const log = createLogger('worker-host');

const RESTART_DELAY_MS = 1_000;
const SHUTDOWN_TIMEOUT_MS = 3_000;

export interface WorkerHostOptions {
  readonly entry: string;
  readonly dataDir: string;
  readonly resourcesDir: string;
  readonly appVersion: string;
  /**
   * The worker ended because the catalog was made by a newer version of the app. It is not
   * started again: it would end the same way each time.
   */
  readonly onNewerCatalog: () => void;
  /**
   * A worker process was started, the first or one after a crash: what the worker only keeps in
   * memory is to be given to it again.
   */
  readonly onStart?: () => void;
}

/**
 * Runs the catalog worker in an Electron utility process, restarts it if it crashes, and gives
 * every window a direct MessagePort to it (so searches never transit through the main process). A
 * worker that cannot open the catalog, made by a newer version of the app, is not restarted.
 */
export class WorkerHost {
  private readonly options: WorkerHostOptions;
  private readonly windows = new Set<WebContents>();
  private child: UtilityProcess | null = null;
  private client: RpcClient<WorkerHostApi> | null = null;
  private stopping = false;

  constructor(options: WorkerHostOptions) {
    this.options = options;
  }

  start(): void {
    const { dataDir, resourcesDir, appVersion } = this.options;
    const child = utilityProcess.fork(
      this.options.entry,
      [`--data-dir=${dataDir}`, `--resources-dir=${resourcesDir}`, `--app-version=${appVersion}`],
      { serviceName: WORKER_SERVICE_NAME, stdio: 'inherit' },
    );
    this.child = child;
    this.client = new RpcClient<WorkerHostApi>(channelFor(child));
    child.once('exit', (code) => {
      this.client?.dispose('The worker process exited');
      this.child = null;
      this.client = null;
      if (this.stopping) {
        return;
      }
      if (code === NEWER_CATALOG_EXIT_CODE) {
        log.error('The worker cannot open a catalog made by a newer version; not restarting.');
        this.options.onNewerCatalog();
        return;
      }
      log.error(`Worker exited with code ${code}; restarting.`);
      setTimeout(() => {
        this.start();
      }, RESTART_DELAY_MS);
    });
    // After a restart, windows need a port to the new process.
    for (const webContents of this.windows) {
      this.connect(webContents);
    }
    this.options.onStart?.();
  }

  /** Hands `webContents` a fresh MessagePort to the worker. */
  connect(webContents: WebContents): void {
    if (!this.windows.has(webContents)) {
      this.windows.add(webContents);
      webContents.once('destroyed', () => this.windows.delete(webContents));
    }
    if (!this.child) {
      return;
    }
    const { port1, port2 } = new MessageChannelMain();
    this.child.postMessage(RENDERER_PORT_MESSAGE, [port1]);
    webContents.postMessage(IpcChannel.workerPort, null, [port2]);
  }

  call<K extends keyof WorkerHostApi>(
    method: K,
    ...args: RpcArgs<WorkerHostApi, K>
  ): Promise<RpcResult<WorkerHostApi, K>> {
    if (!this.client) {
      return Promise.reject(new Error('The worker is not running'));
    }
    return this.client.call(method, ...args);
  }

  /** Asks the worker to flush and close its database, then terminates it. */
  async stop(): Promise<void> {
    this.stopping = true;
    const { child, client } = this;
    if (!child || !client) {
      return;
    }
    const timeout = new Promise<void>((resolve) => setTimeout(resolve, SHUTDOWN_TIMEOUT_MS));
    await Promise.race([client.call('shutdown').catch(() => undefined), timeout]);
    child.kill();
  }

  /**
   * Synchronous best-effort shutdown for Windows `session-end`, where the app exits as soon as the
   * listener returns: prevents restarts and asks the worker to close its database immediately.
   */
  stopNow(): void {
    this.stopping = true;
    if (this.client !== null) {
      void this.client.call('shutdown').catch(() => undefined);
    }
  }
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
