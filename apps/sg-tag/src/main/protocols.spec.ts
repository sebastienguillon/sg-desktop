import type { WorkerHost } from '@sg/electron-kit/main';
import type { WorkerHostApi } from '@shared/worker-api';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { contentSecurityPolicy, fileId, handleProtocols, registerSchemes } from './protocols';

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

describe('contentSecurityPolicy and registerSchemes', () => {
  it('allows thumb images and media videos, plus dev WebSocket in development', () => {
    const prod = contentSecurityPolicy(null).split('; ');
    expect(prod).toContain("img-src 'self' data: thumb:");
    expect(prod).toContain('media-src media:');
    expect(prod).toContain("connect-src 'self'");
    expect(contentSecurityPolicy('http://localhost:4317').split('; ')).toContain(
      "connect-src 'self' ws://localhost:4317",
    );
  });

  it('registers app, thumb and streaming media schemes', () => {
    electron.protocol.registerSchemesAsPrivileged.mockClear();
    registerSchemes();
    expect(electron.protocol.registerSchemesAsPrivileged).toHaveBeenCalledWith([
      {
        scheme: 'app',
        privileges: { standard: true, secure: true, supportFetchAPI: true, codeCache: true },
      },
      { scheme: 'thumb', privileges: { standard: true, secure: true } },
      { scheme: 'media', privileges: { standard: true, secure: true, stream: true } },
    ]);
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
    handleProtocols(worker as unknown as WorkerHost<WorkerHostApi>, dir);
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
    vi.restoreAllMocks();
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

  it('serves thumbnails by id with immutable caching, handles fetch errors and honors abort', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const serveThumb = electron.handlers.get('thumb')!;

    expect((await serveThumb(new Request('thumb://other/1'))).status).toBe(404);

    worker.call.mockResolvedValueOnce({ kind: 'none' });
    expect((await serveThumb(new Request('thumb://file/5'))).status).toBe(404);

    worker.call.mockResolvedValueOnce({ kind: 'file', path: path.join(dir, '5.webp') });
    electron.net.fetch.mockResolvedValueOnce(new Response('webp-bytes'));
    const ok = await serveThumb(new Request('thumb://file/5?v=1'));
    expect(ok.status).toBe(200);
    expect(ok.headers.get('Content-Type')).toBe('image/webp');
    expect(ok.headers.get('Cache-Control')).toBe('private, max-age=31536000, immutable');

    // A missing cache file returns 404 instead of throwing.
    worker.call.mockResolvedValueOnce({ kind: 'file', path: path.join(dir, 'gone.webp') });
    electron.net.fetch.mockRejectedValueOnce(new Error('ENOENT'));
    expect((await serveThumb(new Request('thumb://file/6?v=1'))).status).toBe(404);

    // Pre-aborted requests skip the worker entirely.
    worker.call.mockClear();
    const aborted = new AbortController();
    aborted.abort();
    expect(
      (await serveThumb(new Request('thumb://file/7?v=1', { signal: aborted.signal }))).status,
    ).toBe(499);
    expect(worker.call).not.toHaveBeenCalled();
  });

  it('deduplicates concurrent OS thumbnail renders and responds before disk persistence completes', async () => {
    const serveThumb = electron.handlers.get('thumb')!;
    const pngBytes = Buffer.from([137, 80, 78, 71]);
    const render = Promise.withResolvers<{ isEmpty: () => boolean; toPNG: () => Buffer }>();
    const storing = Promise.withResolvers<string | null>();
    electron.nativeImage.createThumbnailFromPath.mockReturnValue(render.promise);
    const systemSource = { kind: 'system', sourcePath: path.join(dir, 'raw.heic') };
    worker.call
      .mockResolvedValueOnce(systemSource)
      .mockResolvedValueOnce(systemSource)
      .mockReturnValueOnce(storing.promise);

    const first = serveThumb(new Request('thumb://file/11?v=1'));
    const second = serveThumb(new Request('thumb://file/11?v=1'));
    await vi.waitFor(() => {
      expect(electron.nativeImage.createThumbnailFromPath).toHaveBeenCalledTimes(1);
    });

    render.resolve({ isEmpty: () => false, toPNG: () => pngBytes });
    const [resA, resB] = await Promise.all([first, second]);

    expect(resA.status).toBe(200);
    expect(resB.status).toBe(200);
    expect(resA.headers.get('Content-Type')).toBe('image/png');
    expect(new Uint8Array(await resA.arrayBuffer())).toEqual(new Uint8Array(pngBytes));
    expect(electron.nativeImage.createThumbnailFromPath).toHaveBeenCalledTimes(1);
    expect(worker.call).toHaveBeenCalledWith('storeThumbnail', 11, new Uint8Array(pngBytes));
    storing.resolve(path.join(dir, '11.webp'));
  });

  it('serves indexed video byte ranges and HEAD requests on media:// and honors abort', async () => {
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

    worker.call.mockResolvedValueOnce(clip);
    const head = await serveMedia(new Request('media://file/9', { method: 'HEAD' }));
    expect(head.status).toBe(200);
    expect(head.headers.get('Content-Length')).toBe('10');
    expect(head.body).toBeNull();

    worker.call.mockClear();
    const aborted = new AbortController();
    aborted.abort();
    expect(
      (await serveMedia(new Request('media://file/9', { signal: aborted.signal }))).status,
    ).toBe(499);
    expect(worker.call).not.toHaveBeenCalled();
  });
});
