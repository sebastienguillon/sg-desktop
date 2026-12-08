import type { WebContents } from 'electron';
import { EventEmitter } from 'node:events';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RpcMessage } from '../shared/rpc';
import type { ShutdownApi, WorkerHostOptions } from './worker-host';
import { WorkerHost } from './worker-host';

interface TestApi extends ShutdownApi {
  readonly resolvePath: (id: number) => string | null;
  readonly setKey: (key: string | null) => void;
}

interface FakeChild extends EventEmitter {
  readonly postMessage: ReturnType<typeof vi.fn>;
  readonly kill: ReturnType<typeof vi.fn>;
}

const NEWER_SCHEMA_EXIT = 100;

const electron = vi.hoisted(() => {
  const forked: FakeChild[] = [];
  const forkCalls: {
    readonly entry: string;
    readonly args: readonly string[];
    readonly options: unknown;
  }[] = [];
  return { forked, forkCalls };
});

vi.mock('electron', async () => {
  const events = await import('node:events');
  return {
    utilityProcess: {
      fork: (entry: string, args: readonly string[] = [], options?: unknown) => {
        const child = Object.assign(new events.EventEmitter(), {
          postMessage: vi.fn(),
          kill: vi.fn(() => true),
        });
        electron.forked.push(child);
        electron.forkCalls.push({ entry, args, options });
        return child;
      },
    },
    MessageChannelMain: class {
      readonly port1 = { side: 1 };
      readonly port2 = { side: 2 };
    },
  };
});

interface FakeWindow {
  readonly webContents: WebContents;
  readonly postMessage: ReturnType<typeof vi.fn>;
  readonly send: ReturnType<typeof vi.fn>;
  readonly destroy: () => void;
}

function fakeWebContents(): FakeWindow {
  const emitter = new EventEmitter();
  let destroyed = false;
  const postMessage = vi.fn();
  const send = vi.fn();
  const webContents = Object.assign(emitter, {
    isDestroyed: () => destroyed,
    postMessage,
    send,
  }) as unknown as WebContents;
  return {
    webContents,
    postMessage,
    send,
    destroy: () => {
      destroyed = true;
      emitter.emit('destroyed');
    },
  };
}

describe('WorkerHost', () => {
  let onNewerSchema: ReturnType<typeof vi.fn<() => void>>;
  let onRestartLimit: ReturnType<typeof vi.fn<(count: number) => void>>;

  const exitLast = (code: number): void => {
    electron.forked.at(-1)?.emit('exit', code);
  };

  const createHost = (overrides: Partial<WorkerHostOptions> = {}): WorkerHost<TestApi> =>
    new WorkerHost<TestApi>({
      entry: 'worker.js',
      args: ['--data-dir=data', '--resources-dir=resources', '--app-version=0.0.0'],
      serviceName: 'App Worker',
      rendererPortMessage: 'app:renderer-port',
      portChannel: 'worker:port',
      disconnectChannel: 'worker:disconnected',
      label: 'worker',
      newerSchemaExitCode: NEWER_SCHEMA_EXIT,
      onNewerSchema,
      onRestartLimit,
      ...overrides,
    });

  beforeEach(() => {
    electron.forked.length = 0;
    electron.forkCalls.length = 0;
    vi.useFakeTimers();
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    onNewerSchema = vi.fn<() => void>();
    onRestartLimit = vi.fn<(count: number) => void>();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('forks the utility process with the configured entry, arguments and service name', () => {
    const host = createHost();
    host.start();

    expect(electron.forkCalls).toEqual([
      {
        entry: 'worker.js',
        args: ['--data-dir=data', '--resources-dir=resources', '--app-version=0.0.0'],
        options: { serviceName: 'App Worker', stdio: 'inherit' },
      },
    ]);
  });

  it('reports a newer schema exit once and never restarts the worker', async () => {
    const host = createHost({ label: 'indexer' });
    host.start();
    const pending = host.call('resolvePath', 1);

    exitLast(NEWER_SCHEMA_EXIT);

    await expect(pending).rejects.toThrow('The indexer process exited');
    expect(onNewerSchema).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(electron.forked).toHaveLength(1);
    await expect(host.call('resolvePath', 1)).rejects.toThrow('The indexer is not running');
  });

  it('backs off exponentially across rapid crashes, caps retries, and resets after healthy uptime', async () => {
    const host = createHost({
      baseRestartDelayMs: 1_000,
      maxRestartDelayMs: 4_000,
      maxRestarts: 3,
      stableUptimeMs: 10_000,
    });
    host.start();
    expect(electron.forked).toHaveLength(1);

    // Crash 1 -> 1s delay
    exitLast(1);
    await vi.advanceTimersByTimeAsync(999);
    expect(electron.forked).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(electron.forked).toHaveLength(2);

    // Crash 2 -> 2s delay
    exitLast(1);
    await vi.advanceTimersByTimeAsync(1_999);
    expect(electron.forked).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(electron.forked).toHaveLength(3);

    // Stay up past stableUptimeMs -> resets backoff to 1s and consecutive crash count to 0.
    await vi.advanceTimersByTimeAsync(10_000);
    exitLast(1);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(electron.forked).toHaveLength(4);

    // Now crash rapidly past maxRestarts (2nd, 3rd restart, then 4th crash gives up).
    exitLast(1);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(electron.forked).toHaveLength(5);

    exitLast(1);
    await vi.advanceTimersByTimeAsync(4_000);
    expect(electron.forked).toHaveLength(6);

    exitLast(1);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(electron.forked).toHaveLength(6);
    expect(onRestartLimit).toHaveBeenCalledTimes(1);
    expect(onRestartLimit).toHaveBeenCalledWith(4);
  });

  it('notifies connected windows on worker exit and ignores destroyed windows', () => {
    const host = createHost();
    host.start();
    const live = fakeWebContents();
    const gone = fakeWebContents();
    host.connect(live.webContents);
    host.connect(gone.webContents);
    gone.destroy();

    exitLast(1);

    expect(live.send).toHaveBeenCalledWith('worker:disconnected');
    expect(gone.send).not.toHaveBeenCalled();
  });

  it('runs async onStart before reconnecting renderer ports', async () => {
    const order: string[] = [];
    const releases: (() => void)[] = [];
    const host = createHost({
      onStart: () =>
        new Promise<void>((resolve) => {
          order.push('onStart:begin');
          releases.push(() => {
            order.push('onStart:end');
            resolve();
          });
        }),
    });
    const window = fakeWebContents();
    window.postMessage.mockImplementation(() => {
      order.push('connect');
    });

    host.start();
    host.connect(window.webContents);
    expect(order).toEqual(['onStart:begin']);
    expect(window.postMessage).not.toHaveBeenCalled();

    releases.shift()?.();
    await Promise.resolve();
    expect(order).toEqual(['onStart:begin', 'onStart:end', 'connect']);
    expect(window.postMessage).toHaveBeenCalledTimes(1);

    // After a crash restart, onStart again runs before the replacement port is handed over.
    exitLast(1);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(window.postMessage).toHaveBeenCalledTimes(1);
    releases.shift()?.();
    await Promise.resolve();
    expect(window.postMessage).toHaveBeenCalledTimes(2);
  });

  it('cancels a pending restart timer in stop() and stopNow()', async () => {
    const host1 = createHost();
    host1.start();
    exitLast(1);
    expect(vi.getTimerCount()).toBe(1);

    await host1.stop();
    expect(vi.getTimerCount()).toBe(0);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(electron.forked).toHaveLength(1);

    const host2 = createHost();
    host2.start();
    exitLast(1);
    expect(vi.getTimerCount()).toBe(1);

    host2.stopNow();
    expect(vi.getTimerCount()).toBe(0);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(electron.forked).toHaveLength(2);
  });

  it('waits for shutdown RPC, calls kill(), and awaits child exit bounded by killTimeoutMs', async () => {
    const host = createHost({ shutdownTimeoutMs: 3_000, killTimeoutMs: 2_000 });
    host.start();
    const child = electron.forked[0]!;

    // Reply to the shutdown RPC when sent.
    child.postMessage.mockImplementation((msg: RpcMessage) => {
      if (msg.t === 'req' && msg.method === 'shutdown') {
        queueMicrotask(() => {
          child.emit('message', { t: 'res', id: msg.id, value: undefined });
        });
      }
    });

    let settled = false;
    const stopping = host.stop().then(() => {
      settled = true;
    });

    // Flush microtasks so the shutdown RPC settles and triggers child.kill() without advancing time.
    await vi.advanceTimersByTimeAsync(0);
    expect(child.kill).toHaveBeenCalledTimes(1);
    expect(settled).toBe(false);

    // stop() resolves as soon as the killed child emits exit.
    child.emit('exit', 0);
    await stopping;
    expect(settled).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('resolves stop() after killTimeoutMs if a killed child never emits exit', async () => {
    const host = createHost({ shutdownTimeoutMs: 1_000, killTimeoutMs: 500 });
    host.start();
    const child = electron.forked[0]!;

    let settled = false;
    const stopping = host.stop().then(() => {
      settled = true;
    });

    await vi.advanceTimersByTimeAsync(1_000);
    expect(child.kill).toHaveBeenCalledTimes(1);
    expect(settled).toBe(false);

    await vi.advanceTimersByTimeAsync(500);
    await stopping;
    expect(settled).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('ignores newer-schema exits while stopping', async () => {
    const host = createHost();
    host.start();

    const stopping = host.stop();
    exitLast(NEWER_SCHEMA_EXIT);
    await stopping;

    await vi.advanceTimersByTimeAsync(60_000);
    expect(onNewerSchema).not.toHaveBeenCalled();
    expect(electron.forked).toHaveLength(1);
  });
});
