import { describe, expect, it, vi } from 'vitest';
import type { Channel, RpcMessage } from './rpc';
import { RpcServer } from './rpc';
import type {
  WorkerMessagePort,
  WorkerMessageTarget,
  WorkerWindowMessageEvent,
} from './worker-port-client';
import { WorkerPortClient } from './worker-port-client';

interface Api {
  readonly echo: (text: string) => string;
  readonly hang: () => Promise<string>;
}

interface Events {
  readonly status: { readonly ready: boolean };
}

class FakeWindow implements WorkerMessageTarget {
  readonly listeners = new Set<(event: WorkerWindowMessageEvent) => void>();

  addEventListener(_type: 'message', listener: (event: WorkerWindowMessageEvent) => void): void {
    this.listeners.add(listener);
  }

  removeEventListener(_type: 'message', listener: (event: WorkerWindowMessageEvent) => void): void {
    this.listeners.delete(listener);
  }

  dispatch(event: WorkerWindowMessageEvent): void {
    for (const listener of [...this.listeners]) {
      listener(event);
    }
  }
}

interface FakePortPair {
  readonly rendererPort: WorkerMessagePort & { started: boolean; closed: boolean };
  readonly server: RpcServer<Api, Events>;
}

function createServerPort(prefix = ''): FakePortPair {
  const rendererListeners = new Set<(event: { readonly data: unknown }) => void>();
  const serverListeners = new Set<(message: RpcMessage) => void>();

  const rendererPort = {
    started: false,
    closed: false,
    postMessage: (message: unknown) => {
      if (rendererPort.closed) {
        return;
      }
      queueMicrotask(() => {
        for (const listener of serverListeners) {
          listener(structuredClone(message) as RpcMessage);
        }
      });
    },
    start: () => {
      rendererPort.started = true;
    },
    close: () => {
      rendererPort.closed = true;
    },
    addEventListener: (_type: 'message', listener: (event: { readonly data: unknown }) => void) => {
      rendererListeners.add(listener);
    },
    removeEventListener: (
      _type: 'message',
      listener: (event: { readonly data: unknown }) => void,
    ) => {
      rendererListeners.delete(listener);
    },
  };

  const serverChannel: Channel = {
    send: (message) => {
      if (rendererPort.closed) {
        return;
      }
      queueMicrotask(() => {
        const cloned = structuredClone(message);
        for (const listener of rendererListeners) {
          listener({ data: cloned });
        }
      });
    },
    listen: (handler) => {
      serverListeners.add(handler);
      return () => serverListeners.delete(handler);
    },
  };

  const server = new RpcServer<Api, Events>(serverChannel, {
    echo: (text) => `${prefix}${text}`,
    hang: () => new Promise<string>(() => undefined),
  });

  return { rendererPort, server };
}

describe('WorkerPortClient', () => {
  it('waits for the first port, ignores foreign sources, and delivers calls and events', async () => {
    const view = new FakeWindow();
    const requestPort = vi.fn();
    const onConnect = vi.fn();
    const client = new WorkerPortClient<Api, Events>({
      view,
      portMessage: 'app:worker-port',
      disconnectMessage: 'app:worker-disconnected',
      label: 'indexer',
      requestPort,
      onConnect,
    });

    expect(requestPort).toHaveBeenCalledTimes(1);

    const events: boolean[] = [];
    client.on('status', ({ ready }) => events.push(ready));
    const pendingCall = client.call('echo', 'hello');

    // A message from another window is ignored.
    const foreign = createServerPort('foreign:');
    view.dispatch({ source: {}, data: 'app:worker-port', ports: [foreign.rendererPort] });
    expect(foreign.rendererPort.started).toBe(false);
    expect(onConnect).not.toHaveBeenCalled();

    // The real port attaches and unblocks queued calls.
    const first = createServerPort('v1:');
    view.dispatch({ source: view, data: 'app:worker-port', ports: [first.rendererPort] });

    expect(first.rendererPort.started).toBe(true);
    expect(onConnect).toHaveBeenCalledTimes(1);
    expect(await pendingCall).toBe('v1:hello');

    first.server.emit('status', { ready: true });
    await Promise.resolve();
    expect(events).toEqual([true]);

    client.dispose();
    expect(first.rendererPort.closed).toBe(true);
    expect(view.listeners.size).toBe(0);
  });

  it('rejects in-flight and intermediate calls on disconnect, then resumes on the next port', async () => {
    const view = new FakeWindow();
    const onConnect = vi.fn();
    const onDisconnect = vi.fn();
    const client = new WorkerPortClient<Api, Events>({
      view,
      portMessage: 'app:worker-port',
      disconnectMessage: 'app:worker-disconnected',
      label: 'indexer',
      requestPort: vi.fn(),
      onConnect,
      onDisconnect,
    });

    const events: boolean[] = [];
    client.on('status', ({ ready }) => events.push(ready));

    const first = createServerPort('v1:');
    view.dispatch({ source: view, data: 'app:worker-port', ports: [first.rendererPort] });

    const inFlight = client.call('hang');
    view.dispatch({ source: view, data: 'app:worker-disconnected', ports: [] });

    await expect(inFlight).rejects.toThrow('The indexer process exited');
    expect(first.rendererPort.closed).toBe(true);
    expect(onDisconnect).toHaveBeenCalledTimes(1);

    // Calls issued while disconnected fail promptly instead of hanging.
    await expect(client.call('echo', 'during-restart')).rejects.toThrow(
      'The indexer is not running',
    );

    // A replacement port restores calls and preserves existing event subscriptions.
    const second = createServerPort('v2:');
    view.dispatch({ source: view, data: 'app:worker-port', ports: [second.rendererPort] });
    expect(onConnect).toHaveBeenCalledTimes(2);
    expect(await client.call('echo', 'back')).toBe('v2:back');

    second.server.emit('status', { ready: false });
    await Promise.resolve();
    expect(events).toEqual([false]);

    client.dispose();
  });

  it('replaces an active port when a newer one arrives without a prior disconnect', async () => {
    const view = new FakeWindow();
    const client = new WorkerPortClient<Api, Events>({
      view,
      portMessage: 'app:worker-port',
      requestPort: vi.fn(),
    });

    const first = createServerPort('v1:');
    view.dispatch({ source: view, data: 'app:worker-port', ports: [first.rendererPort] });
    const inFlight = client.call('hang');

    const second = createServerPort('v2:');
    view.dispatch({ source: view, data: 'app:worker-port', ports: [second.rendererPort] });

    await expect(inFlight).rejects.toThrow('The worker connection was replaced');
    expect(first.rendererPort.closed).toBe(true);
    expect(await client.call('echo', 'ok')).toBe('v2:ok');

    client.dispose();
  });

  it('rejects callers waiting for the first connection when disposed', async () => {
    const view = new FakeWindow();
    const client = new WorkerPortClient<Api, Events>({
      view,
      portMessage: 'app:worker-port',
      requestPort: vi.fn(),
    });

    const pending = client.call('echo', 'never');
    client.dispose();

    await expect(pending).rejects.toThrow('The worker client was closed');
    await expect(client.call('echo', 'after')).rejects.toThrow('The worker client was closed');
  });
});
