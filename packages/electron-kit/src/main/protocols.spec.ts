import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  APP_ORIGIN,
  appFile,
  contentSecurityPolicy,
  handleAppProtocol,
  IMMUTABLE_CACHE_HEADERS,
  registerSchemes,
  serveApp,
} from './protocols';

type ProtocolHandler = (request: Request) => Promise<Response>;

const electron = vi.hoisted(() => {
  const handlers = new Map<string, ProtocolHandler>();
  return {
    handlers,
    net: { fetch: vi.fn() },
    protocol: {
      handle: vi.fn((scheme: string, handler: ProtocolHandler) => {
        handlers.set(scheme, handler);
      }),
      registerSchemesAsPrivileged: vi.fn(),
    },
  };
});

vi.mock('electron', () => ({
  net: electron.net,
  protocol: electron.protocol,
}));

describe('contentSecurityPolicy', () => {
  it('builds a strict production policy with optional image and media schemes', () => {
    const minimal = contentSecurityPolicy().split('; ');
    expect(minimal).toContain("default-src 'self'");
    expect(minimal).toContain("script-src 'self'");
    expect(minimal).toContain("style-src 'self' 'unsafe-inline'");
    expect(minimal).toContain("img-src 'self' data:");
    expect(minimal.some((directive) => directive.startsWith('media-src'))).toBe(false);
    expect(minimal).toContain("connect-src 'self'");
    expect(minimal).toContain("object-src 'none'");

    const withImages = contentSecurityPolicy({ imageSchemes: ['poster'] });
    expect(withImages).toContain("img-src 'self' data: poster:;");
    expect(withImages).not.toContain('media-src');

    const withMedia = contentSecurityPolicy({
      imageSchemes: ['thumb'],
      mediaSchemes: ['media', 'track:'],
    }).split('; ');
    expect(withMedia).toContain("img-src 'self' data: thumb:");
    expect(withMedia).toContain('media-src media: track:');
  });

  it('allows the dev server WebSocket in connect-src without trailing slashes', () => {
    expect(contentSecurityPolicy({ devServer: 'http://localhost:4317/' })).toContain(
      "connect-src 'self' ws://localhost:4317;",
    );
    expect(contentSecurityPolicy({ devServer: 'http://localhost:4320' })).toContain(
      "connect-src 'self' ws://localhost:4320;",
    );
  });
});

describe('registerSchemes', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('registers app:// with codeCache and any extra schemes with optional stream privilege', () => {
    registerSchemes([{ scheme: 'thumb' }, { scheme: 'media', stream: true }]);
    expect(electron.protocol.registerSchemesAsPrivileged).toHaveBeenCalledExactlyOnceWith([
      {
        scheme: 'app',
        privileges: { standard: true, secure: true, supportFetchAPI: true, codeCache: true },
      },
      { scheme: 'thumb', privileges: { standard: true, secure: true } },
      { scheme: 'media', privileges: { standard: true, secure: true, stream: true } },
    ]);
  });
});

describe('appFile', () => {
  const root = path.resolve('/app/dist/renderer/browser');

  it('maps app://bundle URLs to files under root', () => {
    expect(APP_ORIGIN).toBe('app://bundle');
    expect(IMMUTABLE_CACHE_HEADERS['Cache-Control']).toBe('private, max-age=31536000, immutable');
    expect(appFile('app://bundle/main-ABC.js', root)).toBe(path.join(root, 'main-ABC.js'));
    expect(appFile('app://bundle/media/Inter%20Variable.woff2', root)).toBe(
      path.join(root, 'media', 'Inter Variable.woff2'),
    );
    expect(appFile('app://bundle/', root)).toBe(root);
  });

  it('refuses foreign hosts, bad encodings and paths that escape root', () => {
    for (const url of [
      'app://bundle/../../secret.txt',
      'app://bundle/%2e%2e/%2e%2e/secret.txt',
      'app://bundle/..%2F..%2Fsecret.txt',
      'app://bundle/..%5C..%5Csecret.txt',
      'app://bundle/C:/Windows/win.ini',
    ]) {
      const file = appFile(url, root);
      expect(file === root || file?.startsWith(root + path.sep), url).toBe(true);
    }
    expect(appFile('app://other/main.js', root)).toBeNull();
    expect(appFile('app://bundle/%E0%A4%A', root)).toBeNull();
    expect(appFile('not a url', root)).toBeNull();
  });
});

describe('serveApp and handleAppProtocol', () => {
  let dir: string;

  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), 'electron-kit-protocols-'));
    mkdirSync(path.join(dir, 'nested'));
    writeFileSync(path.join(dir, 'index.html'), '<!doctype html>', 'utf8');
    writeFileSync(path.join(dir, 'main.js'), 'export {};', 'utf8');
    electron.handlers.clear();
    vi.clearAllMocks();
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  });

  it('serves assets, falls back to index.html with CSP on routes, and refuses other hosts', async () => {
    const csp = contentSecurityPolicy({ imageSchemes: ['thumb'] });
    handleAppProtocol(dir, csp);
    const handler = electron.handlers.get('app')!;

    expect((await handler(new Request('app://other/index.html'))).status).toBe(403);

    electron.net.fetch.mockResolvedValueOnce(
      new Response('<!doctype html>', { headers: { 'Content-Type': 'text/html' } }),
    );
    const route = await handler(new Request('app://bundle/settings'));
    expect(route.status).toBe(200);
    expect(route.headers.get('Content-Security-Policy')).toBe(csp);

    // A directory path falls back to index.html rather than fetching the directory.
    electron.net.fetch.mockResolvedValueOnce(
      new Response('<!doctype html>', { headers: { 'Content-Type': 'text/html' } }),
    );
    const folder = await handler(new Request('app://bundle/nested'));
    expect(folder.status).toBe(200);
    expect(folder.headers.get('Content-Security-Policy')).toBe(csp);

    electron.net.fetch.mockResolvedValueOnce(
      new Response('code', { headers: { 'Content-Type': 'text/javascript' } }),
    );
    const asset = await handler(new Request('app://bundle/main.js'));
    expect(asset.status).toBe(200);
    expect(asset.headers.get('Content-Security-Policy')).toBeNull();
  });

  it('propagates request.signal to net.fetch and short-circuits aborted requests', async () => {
    const csp = contentSecurityPolicy();
    const aborted = new AbortController();
    aborted.abort();
    const skipped = await serveApp(
      new Request('app://bundle/main.js', { signal: aborted.signal }),
      dir,
      csp,
    );
    expect(skipped.status).toBe(499);
    expect(electron.net.fetch).not.toHaveBeenCalled();

    const controller = new AbortController();
    electron.net.fetch.mockImplementationOnce(() => {
      controller.abort();
      return Promise.reject(new DOMException('Aborted', 'AbortError'));
    });
    const canceled = await serveApp(
      new Request('app://bundle/main.js', { signal: controller.signal }),
      dir,
      csp,
    );
    expect(canceled.status).toBe(499);
    expect(electron.net.fetch).toHaveBeenCalledWith(expect.stringContaining('main.js'), {
      signal: expect.any(AbortSignal) as AbortSignal,
    });
  });
});
