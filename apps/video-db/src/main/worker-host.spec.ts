import { NEWER_CATALOG_EXIT_CODE } from '@shared/worker-api';
import type { EventEmitter } from 'node:events';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WorkerHost } from './worker-host';

/** The worker processes started so far. Each ends when a test has it emit `exit`. */
const forked = vi.hoisted((): EventEmitter[] => []);
/** Arguments passed to each `utilityProcess.fork` call. */
const forkedArgs = vi.hoisted((): (readonly string[])[] => []);

// Electron is only there inside the app. The host is given what it uses of it: processes that
// start nothing, and message channels.
vi.mock('electron', async () => {
  const events = await import('node:events');
  return {
    utilityProcess: {
      fork: (_entry: string, args: readonly string[] = []) => {
        const child = Object.assign(new events.EventEmitter(), {
          postMessage: () => undefined,
          kill: () => true,
        });
        forked.push(child);
        forkedArgs.push(args);
        return child;
      },
    },
    MessageChannelMain: class {
      readonly port1 = {};
      readonly port2 = {};
    },
  };
});

describe('WorkerHost', () => {
  /** Called when the worker ended because the catalog was made by a newer version. */
  let onNewerCatalog: ReturnType<typeof vi.fn<() => void>>;
  let host: WorkerHost;

  /** Ends the worker process started last, as the process itself would. */
  const exit = (code: number): void => {
    forked.at(-1)?.emit('exit', code);
  };

  beforeEach(() => {
    forked.length = 0;
    forkedArgs.length = 0;
    vi.useFakeTimers();
    // The host logs each exit as an error.
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    onNewerCatalog = vi.fn<() => void>();
    host = new WorkerHost({
      entry: 'worker.js',
      dataDir: 'data',
      resourcesDir: 'resources',
      appVersion: '0.0.0',
      onNewerCatalog,
    });
    host.start();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('passes data, resources and version arguments to the worker', () => {
    expect(forkedArgs).toEqual([
      ['--data-dir=data', '--resources-dir=resources', '--app-version=0.0.0'],
    ]);
  });

  it('says once that the catalog was made by a newer version, and starts no worker again', async () => {
    const pending = host.call('resolvePath', 1);

    exit(NEWER_CATALOG_EXIT_CODE);

    await expect(pending).rejects.toThrow('The worker process exited');
    expect(onNewerCatalog).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(forked).toHaveLength(1);
    expect(onNewerCatalog).toHaveBeenCalledTimes(1);
    await expect(host.call('resolvePath', 1)).rejects.toThrow('The worker is not running');
  });

  it('starts the worker again a moment after it ends for any other reason', async () => {
    exit(1);

    // Not at once: a worker that fails as soon as it starts would be started without a pause.
    expect(forked).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(forked).toHaveLength(2);
    expect(onNewerCatalog).not.toHaveBeenCalled();
  });

  it('says nothing of a worker that ends while the app is stopping', async () => {
    const stopping = host.stop();

    exit(NEWER_CATALOG_EXIT_CODE);
    await stopping;

    await vi.advanceTimersByTimeAsync(60_000);
    expect(onNewerCatalog).not.toHaveBeenCalled();
    expect(forked).toHaveLength(1);
  });

  it('stops restarts synchronously when stopNow is called for session end', async () => {
    host.stopNow();
    exit(1);

    await vi.advanceTimersByTimeAsync(60_000);
    expect(forked).toHaveLength(1);
    expect(onNewerCatalog).not.toHaveBeenCalled();
  });
});
