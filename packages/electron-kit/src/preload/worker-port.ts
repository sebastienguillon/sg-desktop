import { ipcRenderer } from 'electron';

export interface ForwardWorkerPortOptions {
  /** Main → renderer IPC channel carrying a transferred worker `MessagePort`. */
  readonly portChannel: string;
  /** `window.postMessage` payload used to hand the port to the page. */
  readonly portMessage: string;
  /** Optional main → renderer IPC channel announcing that the worker process exited. */
  readonly disconnectChannel?: string;
  /** `window.postMessage` payload used to tell the page the worker exited. */
  readonly disconnectMessage?: string;
}

/**
 * Forwards transferred worker MessagePorts (and optional disconnect notices) from `ipcRenderer`
 * to the page via `window.postMessage`, scoped to the page's own origin. MessagePorts cannot
 * cross `contextBridge`, so they travel this way.
 */
export function forwardWorkerPort(options: ForwardWorkerPortOptions): () => void {
  const onPort = (event: Electron.IpcRendererEvent): void => {
    if (event.ports.length === 0) {
      return;
    }
    window.postMessage(options.portMessage, window.location.origin, [...event.ports]);
  };
  ipcRenderer.on(options.portChannel, onPort);

  let onDisconnect: (() => void) | null = null;
  if (options.disconnectChannel !== undefined && options.disconnectMessage !== undefined) {
    const { disconnectMessage } = options;
    onDisconnect = () => {
      window.postMessage(disconnectMessage, window.location.origin);
    };
    ipcRenderer.on(options.disconnectChannel, onDisconnect);
  }

  return () => {
    ipcRenderer.off(options.portChannel, onPort);
    if (options.disconnectChannel !== undefined && onDisconnect !== null) {
      ipcRenderer.off(options.disconnectChannel, onDisconnect);
    }
  };
}
