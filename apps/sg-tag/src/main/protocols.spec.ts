import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { appFile, contentSecurityPolicy, fileId, handleProtocols } from './protocols';
import type { WorkerHost } from './worker-host';

type ProtocolHandler = (request: Request) => Promise<Response>;

const electron = vi.hoisted(() => {
  const handlers = new Map<string, ProtocolHandler>();
  return {
    handlers,
    nativeImage: {
      createThumbnailFromPath: vi.fn(),
    },
    net: {
      fetch: vi.fn(),
    },
    protocol: {
      handle: vi.fn((scheme: string, handler: ProtocolHandler) => {
        handlers.set(scheme, handler);
      }),
      registerSchemesAsPrivileged: vi.fn(),
    },
  };
});

vi.mock('electron', () => ({
  nativeImage: electron.nativeImage,
  net: electron.net,
  protocol: electron.protocol,
}));

describe('appFile', () => {
  const root = path.resolve('/app/dist/renderer/browser');

  it('maps app URLs to the files of the bundle', () => {
    expect(appFile('app://bundle/main-ABC.js', root)).toBe(path.join(root, 'main-ABC.js'));
    expect(appFile('app://bundle/media/Inter%20Variable.woff2', root)).toBe(
      path.join(root, 'media', 'Inter Variable.woff2'),
    );
    expect(appFile('app://bundle/', root)).toBe(root);
  });

  it('never leaves the bundle', () => {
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
  });
});

describe('fileId', () => {
  it('reads the id of a thumbnail or a video', () => {
    expect(fileId('thumb://file/42')).toBe(42);
    expect(fileId('thumb://file/42?v=1700000000000')).toBe(42);
    expect(fileId('media://file/7?v=1700000000000')).toBe(7);
  });

  it('refuses URLs of another shape', () => {
    expect(fileId('thumb://other/42')).toBeNull();
    expect(fileId('thumb://file/')).toBeNull();
    expect(fileId('thumb://file/photo.jpg')).toBeNull();
    expect(fileId('thumb://file/0')).toBeNull();
    expect(fileId('thumb://file/42/43')).toBeNull();
    expect(fileId('not a url')).toBeNull();
  });
});

describe('handleProtocols', () => {
  let dir: string;
  let worker: { readonly call: ReturnType<typeof vi.fn> };

  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), 'sg-tag-protocols-'));
    writeFileSync(path.join(dir, 'index.html'), '<!doctype html>', 'utf8');
    writeFileSync(path.join(dir, 'app.js'), 'console.log(1)', 'utf8');
    electron.handlers.clear();
    vi.clearAllMocks();
    worker = { call: vi.fn() };
    handleProtocols(worker as unknown as WorkerHost, dir);
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it('serves bundle files with CSP on HTML and rejects other hosts on app://', async () => {
    const serveApp = electron.handlers.get('app')!;

    const forbidden = await serveApp(new Request('app://other/index.html'));
    expect(forbidden.status).toBe(403);

    electron.net.fetch.mockResolvedValueOnce(
      new Response('<!doctype html>', { headers: { 'Content-Type': 'text/html' } }),
    );
    const route = await serveApp(new Request('app://bundle/tags'));
    expect(route.status).toBe(200);
    expect(route.headers.get('Content-Security-Policy')).toBe(contentSecurityPolicy(null));

    electron.net.fetch.mockResolvedValueOnce(
      new Response('code', { headers: { 'Content-Type': 'text/javascript' } }),
    );
    const asset = await serveApp(new Request('app://bundle/app.js'));
    expect(asset.status).toBe(200);
    expect(asset.headers.get('Content-Security-Policy')).toBeNull();
  });

  it('serves thumbnails by id and returns 404 for unknown or invalid requests', async () => {
    const serveThumb = electron.handlers.get('thumb')!;

    expect((await serveThumb(new Request('thumb://other/1'))).status).toBe(404);

    worker.call.mockResolvedValueOnce({ kind: 'none' });
    expect((await serveThumb(new Request('thumb://file/5'))).status).toBe(404);

    worker.call.mockResolvedValueOnce({ kind: 'file', path: path.join(dir, '5.webp') });
    electron.net.fetch.mockResolvedValueOnce(new Response('webp-bytes'));
    const ok = await serveThumb(new Request('thumb://file/5?v=1'));
    expect(ok.status).toBe(200);
    expect(ok.headers.get('Content-Type')).toBe('image/webp');
    expect(ok.headers.get('Cache-Control')).toContain('immutable');
  });

  it('serves indexed video byte ranges on media:// and 404 when absent', async () => {
    const serveMedia = electron.handlers.get('media')!;
    const clip = path.join(dir, 'clip.mp4');
    writeFileSync(clip, '0123456789');

    worker.call.mockResolvedValueOnce(null);
    expect((await serveMedia(new Request('media://file/9'))).status).toBe(404);

    worker.call.mockResolvedValueOnce(clip);
    const partial = await serveMedia(
      new Request('media://file/9', { headers: { Range: 'bytes=2-5' } }),
    );
    expect(partial.status).toBe(206);
    expect(partial.headers.get('Content-Type')).toBe('video/mp4');
    expect(await partial.text()).toBe('2345');
  });
});
