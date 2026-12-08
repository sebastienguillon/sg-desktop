import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { forwardWorkerPort } from './worker-port';

type IpcListener = (...args: unknown[]) => void;

const electron = vi.hoisted(() => {
  const listeners = new Map<string, Set<IpcListener>>();
  return {
    listeners,
    ipcRenderer: {
      on: vi.fn((channel: string, listener: IpcListener) => {
        let set = listeners.get(channel);
        if (!set) {
          set = new Set();
          listeners.set(channel, set);
        }
        set.add(listener);
      }),
      off: vi.fn((channel: string, listener: IpcListener) => {
        listeners.get(channel)?.delete(listener);
      }),
    },
  };
});

vi.mock('electron', () => ({
  ipcRenderer: electron.ipcRenderer,
}));

describe('forwardWorkerPort', () => {
  const postMessage = vi.fn();

  beforeEach(() => {
    electron.listeners.clear();
    electron.ipcRenderer.on.mockClear();
    electron.ipcRenderer.off.mockClear();
    postMessage.mockReset();
    vi.stubGlobal('window', {
      location: { origin: 'app://bundle' },
      postMessage,
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('forwards transferred worker ports to the page origin and ignores portless messages', () => {
    const dispose = forwardWorkerPort({
      portChannel: 'worker:port',
      portMessage: 'app:worker-port',
    });

    const [listener] = [...(electron.listeners.get('worker:port') ?? [])];
    expect(listener).toBeDefined();

    listener?.({ ports: [] });
    expect(postMessage).not.toHaveBeenCalled();

    const fakePort = { id: 'port-1' };
    listener?.({ ports: [fakePort] });
    expect(postMessage).toHaveBeenCalledWith('app:worker-port', 'app://bundle', [fakePort]);

    dispose();
    expect(electron.listeners.get('worker:port')?.size).toBe(0);
  });

  it('forwards worker disconnect notices when configured and unsubscribes both on dispose', () => {
    const dispose = forwardWorkerPort({
      portChannel: 'worker:port',
      portMessage: 'app:worker-port',
      disconnectChannel: 'worker:disconnected',
      disconnectMessage: 'app:worker-disconnected',
    });

    const [disconnectListener] = [...(electron.listeners.get('worker:disconnected') ?? [])];
    expect(disconnectListener).toBeDefined();

    disconnectListener?.({});
    expect(postMessage).toHaveBeenCalledWith('app:worker-disconnected', 'app://bundle');

    dispose();
    expect(electron.listeners.get('worker:port')?.size).toBe(0);
    expect(electron.listeners.get('worker:disconnected')?.size).toBe(0);
  });
});
