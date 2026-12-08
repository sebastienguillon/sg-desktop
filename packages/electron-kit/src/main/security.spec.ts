import type { App, Details, Session } from 'electron';
import { EventEmitter } from 'node:events';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  assertTrustedSender,
  hardenSession,
  installProcessGuards,
  isTrustedSender,
  originOf,
  trustedOriginOf,
} from './security';

type PermissionRequestHandler = (
  webContents: unknown,
  permission: string,
  callback: (granted: boolean) => void,
) => void;
type HeadersReceivedListener = (
  details: { readonly responseHeaders?: Readonly<Record<string, string[]>> },
  callback: (response: { readonly responseHeaders?: Record<string, string[]> }) => void,
) => void;

interface FakeSession {
  requestHandler: PermissionRequestHandler | null;
  checkHandler: (() => boolean) | null;
  headersFilter: { readonly urls: string[] } | null;
  headersListener: HeadersReceivedListener | null;
  readonly session: Session;
}

function createFakeSession(): FakeSession {
  let requestHandler: PermissionRequestHandler | null = null;
  let checkHandler: (() => boolean) | null = null;
  let headersFilter: { readonly urls: string[] } | null = null;
  let headersListener: HeadersReceivedListener | null = null;
  const session = {
    setPermissionRequestHandler: (handler: PermissionRequestHandler): void => {
      requestHandler = handler;
    },
    setPermissionCheckHandler: (handler: () => boolean): void => {
      checkHandler = handler;
    },
    webRequest: {
      onHeadersReceived: (
        filter: { readonly urls: string[] },
        listener: HeadersReceivedListener,
      ): void => {
        headersFilter = filter;
        headersListener = listener;
      },
    },
  } as unknown as Session;
  return {
    get requestHandler() {
      return requestHandler;
    },
    get checkHandler() {
      return checkHandler;
    },
    get headersFilter() {
      return headersFilter;
    },
    get headersListener() {
      return headersListener;
    },
    session,
  };
}

const electron = vi.hoisted(() => {
  const defaultSession = {
    setPermissionRequestHandler: vi.fn(),
    setPermissionCheckHandler: vi.fn(),
    webRequest: { onHeadersReceived: vi.fn() },
  };
  return { defaultSession };
});

vi.mock('electron', () => ({
  app: new EventEmitter(),
  session: { defaultSession: electron.defaultSession },
}));

describe('originOf and trustedOriginOf', () => {
  it('returns the scheme and lowercase host, including port, for valid URLs', () => {
    expect(originOf('app://bundle/index.html')).toBe('app://bundle');
    expect(originOf('APP://Bundle/settings?x=1#top')).toBe('app://bundle');
    expect(originOf('http://localhost:4317/')).toBe('http://localhost:4317');
    expect(trustedOriginOf('app://bundle/')).toBe('app://bundle');
  });

  it('distinguishes opaque-origin schemes that URL.origin groups as "null"', () => {
    const appOrigin = originOf('app://bundle/');
    for (const url of [
      'file:///C:/Users/Alex/Videos/clip.mp4',
      'file:///home/alex/photo.jpg',
      'data:text/html,<p>hi</p>',
      'about:blank',
      'app://other/',
      'http://localhost:4200/',
    ]) {
      expect(originOf(url), url).not.toBe(appOrigin);
    }
  });

  it('returns null from originOf and throws "Not a URL" from trustedOriginOf on invalid input', () => {
    expect(originOf('not a url')).toBeNull();
    expect(originOf('')).toBeNull();
    expect(() => trustedOriginOf('not a url')).toThrow('Not a URL: not a url');
    expect(() => trustedOriginOf('')).toThrow('Not a URL: ');
  });
});

describe('isTrustedSender and assertTrustedSender', () => {
  const origin = 'app://bundle';

  it('accepts frames on the trusted origin regardless of path or host casing', () => {
    const frame = { senderFrame: { url: 'APP://Bundle/settings?tab=general' } } as Parameters<
      typeof isTrustedSender
    >[0];
    expect(isTrustedSender(frame, origin)).toBe(true);
    expect(() => assertTrustedSender(frame, origin, 'openFile')).not.toThrow();
  });

  it('rejects untrusted origins, invalid URLs and closed frames', () => {
    for (const url of [
      'https://example.com/',
      'app://other/',
      'file:///C:/Windows/win.ini',
      'data:text/html,<script></script>',
      'not a url',
    ]) {
      const event = { senderFrame: { url } } as Parameters<typeof isTrustedSender>[0];
      expect(isTrustedSender(event, origin), url).toBe(false);
      expect(() => assertTrustedSender(event, origin, 'pickFolder')).toThrow(
        `Refused pickFolder from ${url}.`,
      );
    }

    const closed = { senderFrame: null } as Parameters<typeof isTrustedSender>[0];
    expect(isTrustedSender(closed, origin)).toBe(false);
    expect(() => assertTrustedSender(closed, origin, 'pickFolder')).toThrow(
      'Refused pickFolder from a closed frame.',
    );
  });
});

describe('hardenSession', () => {
  afterEach(() => {
    vi.clearAllMocks();
  });

  it('denies every permission request and check on the target session', () => {
    const fake = createFakeSession();
    hardenSession({ target: fake.session });

    const granted = vi.fn();
    fake.requestHandler?.({}, 'media', granted);
    expect(granted).toHaveBeenCalledExactlyOnceWith(false);
    expect(fake.checkHandler?.()).toBe(false);
    expect(fake.headersListener).toBeNull();
  });

  it('falls back to session.defaultSession when no target session is passed', () => {
    hardenSession();

    expect(electron.defaultSession.setPermissionRequestHandler).toHaveBeenCalledOnce();
    expect(electron.defaultSession.setPermissionCheckHandler).toHaveBeenCalledOnce();
    expect(electron.defaultSession.webRequest.onHeadersReceived).not.toHaveBeenCalled();
  });

  it('injects the dev Content-Security-Policy header on dev-server responses without duplicating it', () => {
    const fake = createFakeSession();
    const policy = "default-src 'self'; connect-src 'self' ws://localhost:4317";
    hardenSession({ target: fake.session, devCsp: { url: 'http://localhost:4317/', policy } });

    expect(fake.headersFilter).toEqual({ urls: ['http://localhost:4317/*'] });
    const respond = vi.fn();
    fake.headersListener?.(
      {
        responseHeaders: {
          'content-type': ['text/html'],
          'content-security-policy': ["default-src 'none'"],
        },
      },
      respond,
    );
    expect(respond).toHaveBeenCalledExactlyOnceWith({
      responseHeaders: {
        'content-type': ['text/html'],
        'Content-Security-Policy': [policy],
      },
    });
  });
});

describe('installProcessGuards', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('logs uncaught exceptions, unhandled rejections and non-clean child process exits until disposed', () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const proc = new EventEmitter();
    const electronApp = new EventEmitter();
    const onUncaughtException = vi.fn();
    const onUnhandledRejection = vi.fn();
    const onChildProcessGone = vi.fn();

    const dispose = installProcessGuards({
      proc: proc as unknown as Pick<NodeJS.Process, 'on' | 'off'>,
      electronApp: electronApp as unknown as Pick<App, 'on' | 'off'>,
      onUncaughtException,
      onUnhandledRejection,
      onChildProcessGone,
    });

    const boom = new Error('boom');
    proc.emit('uncaughtException', boom);
    expect(onUncaughtException).toHaveBeenCalledExactlyOnceWith(boom);

    proc.emit('unhandledRejection', 'rejected reason');
    expect(onUnhandledRejection).toHaveBeenCalledExactlyOnceWith('rejected reason');

    // Clean exits are ignored.
    const cleanExit: Details = { type: 'Utility', reason: 'clean-exit', exitCode: 0 };
    electronApp.emit('child-process-gone', {}, cleanExit);
    expect(onChildProcessGone).not.toHaveBeenCalled();

    // Crashed child processes are logged and forwarded.
    const crashed: Details = { type: 'GPU', reason: 'crashed', exitCode: 11 };
    electronApp.emit('child-process-gone', {}, crashed);
    expect(onChildProcessGone).toHaveBeenCalledExactlyOnceWith(crashed);
    expect(errorSpy).toHaveBeenCalledTimes(3);

    dispose();
    proc.emit('uncaughtException', new Error('after dispose'));
    proc.emit('unhandledRejection', 'after dispose');
    electronApp.emit('child-process-gone', {}, crashed);
    expect(onUncaughtException).toHaveBeenCalledTimes(1);
    expect(onUnhandledRejection).toHaveBeenCalledTimes(1);
    expect(onChildProcessGone).toHaveBeenCalledTimes(1);
  });
});
