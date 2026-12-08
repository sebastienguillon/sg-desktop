import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Channel, RpcClientOptions, RpcMessage } from './rpc';
import { isRpcMessage, RpcClient, RpcServer } from './rpc';

interface Api {
  readonly add: (a: number, b: number) => number;
  readonly slow: (value: string) => Promise<string>;
  readonly hang: () => Promise<string>;
  readonly fail: () => void;
}

interface Events {
  readonly ping: { readonly count: number };
}

/** Two connected in-memory channels with asynchronous delivery, like real ports. */
function channelPair(): [Channel, Channel] {
  const handlers: [((m: RpcMessage) => void)[], ((m: RpcMessage) => void)[]] = [[], []];
  const side = (self: 0 | 1): Channel => ({
    send: (message) => {
      const peer = handlers[self === 0 ? 1 : 0];
      queueMicrotask(() => {
        for (const handler of peer) {
          handler(structuredClone(message));
        }
      });
    },
    listen: (handler) => {
      handlers[self].push(handler);
      return () => handlers[self].splice(handlers[self].indexOf(handler), 1);
    },
  });
  return [side(0), side(1)];
}

function connect(options?: RpcClientOptions): {
  client: RpcClient<Api, Events>;
  server: RpcServer<Api, Events>;
} {
  const [a, b] = channelPair();
  const server = new RpcServer<Api, Events>(b, {
    add: (x, y) => x + y,
    slow: async (value) => {
      await new Promise((resolve) => setTimeout(resolve, 5));
      return value.toUpperCase();
    },
    hang: () => new Promise<string>(() => undefined),
    fail: () => {
      throw new Error('boom');
    },
  });
  return { client: new RpcClient<Api, Events>(a, options), server };
}

describe('rpc', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('recognizes RPC messages and ignores other values', () => {
    expect(isRpcMessage({ t: 'req', id: 1, method: 'add', args: [] })).toBe(true);
    expect(isRpcMessage({ t: 'res', id: 1, value: 2 })).toBe(true);
    expect(isRpcMessage({ t: 'err', id: 1, message: 'no' })).toBe(true);
    expect(isRpcMessage({ t: 'evt', name: 'ping', payload: null })).toBe(true);
    expect(isRpcMessage({ t: 'other' })).toBe(false);
    expect(isRpcMessage(null)).toBe(false);
    expect(isRpcMessage('req')).toBe(false);
  });

  it('resolves sync and async handlers, matching responses to requests', async () => {
    const { client } = connect();
    const [slow, sum] = await Promise.all([client.call('slow', 'abc'), client.call('add', 2, 3)]);
    expect(sum).toBe(5);
    expect(slow).toBe('ABC');
  });

  it('rejects with the handler error message', async () => {
    const { client } = connect();
    await expect(client.call('fail')).rejects.toThrow('boom');
  });

  it('delivers typed events to named and wildcard listeners', async () => {
    const { client, server } = connect();
    const received = new Promise<number>((resolve) => {
      client.on('ping', ({ count }) => {
        resolve(count);
      });
    });
    const anyReceived: { name: string; payload: unknown }[] = [];
    const unsubscribe = client.onAny((name, payload) => {
      anyReceived.push({ name, payload });
    });

    server.emit('ping', { count: 7 });
    expect(await received).toBe(7);
    expect(anyReceived).toEqual([{ name: 'ping', payload: { count: 7 } }]);

    unsubscribe();
    server.emit('ping', { count: 8 });
    await Promise.resolve();
    expect(anyReceived).toHaveLength(1);
  });

  it('rejects pending and later calls once disposed', async () => {
    const { client } = connect();
    const pending = client.call('slow', 'x');
    client.dispose('gone');
    await expect(pending).rejects.toThrow('gone');
    await expect(client.call('add', 1, 1)).rejects.toThrow('closed');
  });

  it('rejects calls that exceed defaultTimeoutMs or callWithTimeout', async () => {
    vi.useFakeTimers();
    const { client } = connect({ defaultTimeoutMs: 500 });

    const defaultTimedOut = client.call('hang');
    const customTimedOut = client.callWithTimeout(100, 'hang');
    // Attach rejection handlers before advancing timers so neither triggers an unhandled rejection.
    const customCheck = expect(customTimedOut).rejects.toThrow(
      'RPC call to "hang" timed out after 100 ms',
    );
    const defaultCheck = expect(defaultTimedOut).rejects.toThrow(
      'RPC call to "hang" timed out after 500 ms',
    );

    await vi.advanceTimersByTimeAsync(100);
    await customCheck;
    await vi.advanceTimersByTimeAsync(400);
    await defaultCheck;
  });

  it('clears timeout timers when a call settles or the client is disposed', async () => {
    vi.useFakeTimers();
    const { client } = connect({ defaultTimeoutMs: 1_000 });

    const sum = await client.call('add', 4, 6);
    expect(sum).toBe(10);
    expect(vi.getTimerCount()).toBe(0);

    const pending = client.call('hang');
    expect(vi.getTimerCount()).toBe(1);
    client.dispose('stopped');
    await expect(pending).rejects.toThrow('stopped');
    expect(vi.getTimerCount()).toBe(0);
  });

  it('stops taking new requests and emitting after dispose, while still replying to in-flight calls', async () => {
    const sent: RpcMessage[] = [];
    const handlers: ((m: RpcMessage) => void)[] = [];
    const serverChannel: Channel = {
      send: (message) => {
        sent.push(message);
      },
      listen: (handler) => {
        handlers.push(handler);
        return () => {
          handlers.length = 0;
        };
      },
    };
    const pending = Promise.withResolvers<string>();
    const server = new RpcServer<{ readonly slow: () => Promise<string> }, Events>(serverChannel, {
      slow: () => pending.promise,
    });

    handlers[0]?.({ t: 'req', id: 1, method: 'slow', args: [] });
    server.dispose();
    server.emit('ping', { count: 1 });
    expect(handlers).toEqual([]);

    pending.resolve('done');
    await Promise.resolve();

    expect(sent).toEqual([{ t: 'res', id: 1, value: 'done' }]);
  });
});
