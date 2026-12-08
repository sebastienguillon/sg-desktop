import type { App, Details, IpcMainEvent, IpcMainInvokeEvent, Session } from 'electron';
import { app, session } from 'electron';
import { createLogger } from '../shared/log';

const log = createLogger('security');

/**
 * `scheme://host[:port]` of `url`; `null` when it is not a URL. Node's `URL.origin` is `"null"` for
 * schemes it does not know, `app:` included: comparing those would let `file:` or `data:` pages
 * pass for the app.
 */
export function originOf(url: string): string | null {
  const parsed = URL.parse(url);
  return parsed === null ? null : `${parsed.protocol}//${parsed.host.toLowerCase()}`;
}

/** `originOf(url)`, throwing when `url` is not a valid URL. */
export function trustedOriginOf(url: string): string {
  const origin = originOf(url);
  if (origin === null) {
    throw new Error(`Not a URL: ${url}`);
  }
  return origin;
}

/** Whether `event` came from a frame on `trustedOrigin`. */
export function isTrustedSender(
  event: Pick<IpcMainEvent | IpcMainInvokeEvent, 'senderFrame'>,
  trustedOrigin: string,
): boolean {
  const url = event.senderFrame?.url;
  return url !== undefined && originOf(url) === trustedOrigin;
}

/** Rejects an IPC call whose sender frame is missing or not on `trustedOrigin`. */
export function assertTrustedSender(
  event: Pick<IpcMainEvent | IpcMainInvokeEvent, 'senderFrame'>,
  trustedOrigin: string,
  action: string,
): void {
  const url = event.senderFrame?.url;
  if (url === undefined || originOf(url) !== trustedOrigin) {
    throw new Error(`Refused ${action} from ${url ?? 'a closed frame'}.`);
  }
}

/** Content Security Policy to attach to development-server responses. */
export interface DevServerCsp {
  /** Origin or URL of the dev server whose responses receive `policy`, e.g. `http://localhost:4317`. */
  readonly url: string;
  /** Content-Security-Policy header value. */
  readonly policy: string;
}

export interface HardenSessionOptions {
  /** Session to harden; defaults to `session.defaultSession`. */
  readonly target?: Session;
  /**
   * In development, attaches the Content-Security-Policy to the dev server's responses (in
   * production, the `app:` protocol handler sets it).
   */
  readonly devCsp?: DevServerCsp | null;
}

/**
 * Denies every browser permission request and check on `target` (defaulting to
 * `session.defaultSession`), and in development injects the renderer's Content-Security-Policy on
 * responses from the Angular dev server.
 */
export function hardenSession({ target, devCsp = null }: HardenSessionOptions = {}): void {
  const targetSession = target ?? session.defaultSession;
  targetSession.setPermissionRequestHandler((_webContents, _permission, callback) => {
    callback(false);
  });
  targetSession.setPermissionCheckHandler(() => false);
  if (devCsp !== null) {
    const base = devCsp.url.replace(/\/+$/, '');
    targetSession.webRequest.onHeadersReceived({ urls: [`${base}/*`] }, (details, callback) => {
      const responseHeaders: Record<string, string[]> = {};
      for (const [key, value] of Object.entries(details.responseHeaders ?? {})) {
        if (key.toLowerCase() !== 'content-security-policy') {
          responseHeaders[key] = value;
        }
      }
      responseHeaders['Content-Security-Policy'] = [devCsp.policy];
      callback({ responseHeaders });
    });
  }
}

export interface ProcessGuardOptions {
  /** Process emitter to guard; defaults to `process`. */
  readonly proc?: Pick<NodeJS.Process, 'on' | 'off'>;
  /** Electron `app` emitter for `child-process-gone`; defaults to `app`. */
  readonly electronApp?: Pick<App, 'on' | 'off'>;
  /** Optional hook called after logging an uncaught main-process exception. */
  readonly onUncaughtException?: (error: Error) => void;
  /** Optional hook called after logging an unhandled main-process rejection. */
  readonly onUnhandledRejection?: (reason: unknown) => void;
  /** Optional hook called after logging a non-clean child process exit. */
  readonly onChildProcessGone?: (details: Details) => void;
}

/**
 * Logs main-process uncaught exceptions, unhandled promise rejections and unexpected Electron child
 * process exits (`GPU`, `Network`, `Utility`…). Returns a cleanup function that removes all three
 * listeners.
 */
export function installProcessGuards({
  proc = process,
  electronApp = app,
  onUncaughtException,
  onUnhandledRejection,
  onChildProcessGone,
}: ProcessGuardOptions = {}): () => void {
  const handleException = (error: Error): void => {
    log.error('Uncaught exception in main process:', error);
    onUncaughtException?.(error);
  };
  const handleRejection = (reason: unknown): void => {
    log.error('Unhandled rejection in main process:', reason);
    onUnhandledRejection?.(reason);
  };
  const handleChildGone = (_event: Electron.Event, details: Details): void => {
    if (details.reason === 'clean-exit') {
      return;
    }
    log.error(
      `Child process gone (${details.type}): ${details.reason} (exit code ${details.exitCode})`,
    );
    onChildProcessGone?.(details);
  };

  proc.on('uncaughtException', handleException);
  proc.on('unhandledRejection', handleRejection);
  electronApp.on('child-process-gone', handleChildGone);

  return () => {
    proc.off('uncaughtException', handleException);
    proc.off('unhandledRejection', handleRejection);
    electronApp.off('child-process-gone', handleChildGone);
  };
}
