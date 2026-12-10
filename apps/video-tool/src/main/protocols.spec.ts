import { THUMBNAIL_SCHEME, thumbnailUrl, TRACK_SCHEME, trackUrl } from '@shared/desktop-api';
import { AUDIO_EXTENSIONS } from '@shared/model';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RenderThumbnail } from './protocols';
import {
  audioContentType,
  contentSecurityPolicy,
  handleProtocols,
  registerSchemes,
  resourceId,
  THUMBNAIL_HOST,
  ThumbnailCache,
  TRACK_HOST,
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

vi.mock('electron', () => ({ net: electron.net, protocol: electron.protocol }));

const tick = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 1));

describe('contentSecurityPolicy and registerSchemes', () => {
  it('allows thumbnails and audio previews from their schemes only', () => {
    const policy = contentSecurityPolicy(null).split('; ');
    expect(policy).toContain("img-src 'self' data: thumb:");
    expect(policy).toContain('media-src track:');
    expect(policy).toContain("connect-src 'self'");
    expect(policy).toContain("object-src 'none'");
  });

  it('lets the dev server push reloads through its WebSocket', () => {
    expect(contentSecurityPolicy('http://localhost:4318').split('; ')).toContain(
      "connect-src 'self' ws://localhost:4318",
    );
  });

  it('registers app, thumb and streaming track schemes', () => {
    electron.protocol.registerSchemesAsPrivileged.mockClear();
    registerSchemes();
    expect(electron.protocol.registerSchemesAsPrivileged).toHaveBeenCalledWith([
      {
        scheme: 'app',
        privileges: { standard: true, secure: true, supportFetchAPI: true, codeCache: true },
      },
      { scheme: THUMBNAIL_SCHEME, privileges: { standard: true, secure: true } },
      { scheme: TRACK_SCHEME, privileges: { standard: true, secure: true, stream: true } },
    ]);
  });
});

describe('resourceId', () => {
  it('reads back the ids of thumbnailUrl() and trackUrl(), whatever their characters', () => {
    for (const id of ['42', 'b9f1-4c', 'a/b', 'é 日本', '100%', '?#']) {
      expect(resourceId(thumbnailUrl(id), THUMBNAIL_SCHEME, THUMBNAIL_HOST)).toBe(id);
      expect(resourceId(trackUrl(id), TRACK_SCHEME, TRACK_HOST)).toBe(id);
    }
  });

  it('refuses URLs of another shape', () => {
    expect(resourceId(trackUrl('42'), THUMBNAIL_SCHEME, THUMBNAIL_HOST)).toBeNull();
    expect(resourceId('thumb://audio/42', THUMBNAIL_SCHEME, THUMBNAIL_HOST)).toBeNull();
    expect(resourceId('thumb://video/', THUMBNAIL_SCHEME, THUMBNAIL_HOST)).toBeNull();
    expect(resourceId('thumb://video/a/b', THUMBNAIL_SCHEME, THUMBNAIL_HOST)).toBeNull();
    expect(resourceId('thumb://video/%E0%A4%A', THUMBNAIL_SCHEME, THUMBNAIL_HOST)).toBeNull();
    expect(resourceId('not a url', THUMBNAIL_SCHEME, THUMBNAIL_HOST)).toBeNull();
  });

  it('accepts the host in any case, as Chromium may lowercase it or not', () => {
    expect(resourceId('thumb://VIDEO/42', THUMBNAIL_SCHEME, THUMBNAIL_HOST)).toBe('42');
  });
});

describe('audioContentType', () => {
  it('knows every accepted audio extension, in any case', () => {
    for (const extension of AUDIO_EXTENSIONS) {
      expect(audioContentType(`song.${extension.toUpperCase()}`)).toMatch(/^audio\//);
    }
    expect(audioContentType('song.mp3')).toBe('audio/mpeg');
    expect(audioContentType('song.m4a')).toBe('audio/mp4');
    expect(audioContentType('song.opus')).toBe('audio/ogg');
    expect(audioContentType('song.bin')).toBe('application/octet-stream');
  });
});

describe('ThumbnailCache', () => {
  const jpeg = (size: number): Uint8Array => new Uint8Array(size);

  it('renders a thumbnail once, however many times and however soon it is asked for', async () => {
    const render = vi.fn(async () => {
      await tick();
      return jpeg(10);
    });
    const cache = new ThumbnailCache(render);
    const [first, second] = await Promise.all([
      cache.get('1', 'clip.mp4', 12),
      cache.get('1', 'clip.mp4', 12),
    ]);
    expect(await cache.get('1', 'clip.mp4', 12)).toBe(first);
    expect(second).toBe(first);
    expect(render).toHaveBeenCalledOnce();
    expect(render).toHaveBeenCalledWith('clip.mp4', 12, expect.any(AbortSignal));
  });

  it('renders again once the duration is known', async () => {
    const render = vi.fn<RenderThumbnail>(() => Promise.resolve(jpeg(10)));
    const cache = new ThumbnailCache(render);
    await cache.get('1', 'clip.mp4', null);
    await cache.get('1', 'clip.mp4', 12);
    expect(render.mock.calls.map(([file, duration]) => [file, duration])).toEqual([
      ['clip.mp4', null],
      ['clip.mp4', 12],
    ]);
  });

  it('remembers failures, as asking again would fail again', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const render = vi.fn(() => Promise.reject(new Error('Invalid data found')));
    const cache = new ThumbnailCache(render);
    expect(await cache.get('1', 'broken.mp4', 3)).toBeNull();
    expect(await cache.get('1', 'broken.mp4', 3)).toBeNull();
    expect(render).toHaveBeenCalledOnce();
  });

  it('renders at most two at a time', async () => {
    let running = 0;
    let peak = 0;
    const cache = new ThumbnailCache(async () => {
      running++;
      peak = Math.max(peak, running);
      await tick();
      running--;
      return jpeg(10);
    });
    await Promise.all(Array.from({ length: 6 }, (_, id) => cache.get(String(id), `${id}.mp4`, 1)));
    expect(peak).toBe(2);
  });

  it('drops the least recently used thumbnails beyond its size', async () => {
    const render = vi.fn((file: string) => Promise.resolve(jpeg(file === 'big.mp4' ? 1000 : 300)));
    // Room for two small thumbnails (each counts for its bytes plus some overhead), not three.
    const cache = new ThumbnailCache(render, { maxBytes: 1200 });
    await cache.get('a', 'a.mp4', 1);
    await cache.get('b', 'b.mp4', 1);
    await cache.get('a', 'a.mp4', 1);
    await cache.get('c', 'c.mp4', 1);
    expect(render).toHaveBeenCalledTimes(3);
    // `b` was the least recently used.
    await cache.get('a', 'a.mp4', 1);
    expect(render).toHaveBeenCalledTimes(3);
    await cache.get('b', 'b.mp4', 1);
    expect(render).toHaveBeenCalledTimes(4);
    // Too big to keep at all.
    await cache.get('big', 'big.mp4', 1);
    await cache.get('big', 'big.mp4', 1);
    expect(render).toHaveBeenCalledTimes(6);
  });

  it('cancels an in-flight render when all waiters abort without caching a failure', async () => {
    let receivedSignal: AbortSignal | undefined;
    let finishRender: ((bytes: Uint8Array) => void) | null = null;
    const render = vi.fn((_file: string, _duration: number | null, signal?: AbortSignal) => {
      receivedSignal = signal;
      return new Promise<Uint8Array>((resolve, reject) => {
        finishRender = resolve;
        signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
      });
    });
    const cache = new ThumbnailCache(render);

    // Pre-aborted request skips rendering.
    const preAborted = new AbortController();
    preAborted.abort();
    expect(await cache.get('1', 'clip.mp4', 10, preAborted.signal)).toBeNull();
    expect(render).not.toHaveBeenCalled();

    // Two waiters share one render: aborting only the first keeps the render alive.
    const first = new AbortController();
    const second = new AbortController();
    const p1 = cache.get('1', 'clip.mp4', 10, first.signal);
    const p2 = cache.get('1', 'clip.mp4', 10, second.signal);
    first.abort();
    expect(await p1).toBeNull();
    expect(receivedSignal?.aborted).toBe(false);

    // Aborting the last remaining waiter aborts the underlying render.
    second.abort();
    expect(await p2).toBeNull();
    expect(receivedSignal?.aborted).toBe(true);

    // A later request renders cleanly because the abort was not cached as a failure.
    const third = cache.get('1', 'clip.mp4', 10);
    await tick();
    const finish = finishRender as ((bytes: Uint8Array) => void) | null;
    finish?.(jpeg(12));
    expect(await third).toEqual(jpeg(12));
    expect(render).toHaveBeenCalledTimes(2);
  });

  it('evicts cached entries and aborts in-flight renders for removed ids', async () => {
    let inFlightSignal: AbortSignal | undefined;
    const render = vi.fn((file: string, _duration: number | null, signal?: AbortSignal) => {
      if (file === 'pending.mp4') {
        inFlightSignal = signal;
        return new Promise<Uint8Array>((_resolve, reject) => {
          signal?.addEventListener('abort', () =>
            reject(new DOMException('Aborted', 'AbortError')),
          );
        });
      }
      return Promise.resolve(jpeg(10));
    });
    const cache = new ThumbnailCache(render);
    await cache.get('done', 'done.mp4', 5);
    const pending = cache.get('pending', 'pending.mp4', 5);
    await tick();

    cache.evict(['done', 'pending']);
    expect(inFlightSignal?.aborted).toBe(true);
    expect(await pending).toBeNull();

    // Evicted cached item renders fresh on a later request.
    await cache.get('done', 'done.mp4', 5);
    expect(render).toHaveBeenCalledTimes(3);
  });

  it('cancels in-flight renders and ignores further requests once disposed', async () => {
    let inFlightSignal: AbortSignal | undefined;
    const render = vi.fn((_file: string, _duration: number | null, signal?: AbortSignal) => {
      inFlightSignal = signal;
      return new Promise<Uint8Array>((_resolve, reject) => {
        signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
      });
    });
    const cache = new ThumbnailCache(render);
    const pending = cache.get('1', 'clip.mp4', 5);
    await tick();
    cache.dispose();
    expect(inFlightSignal?.aborted).toBe(true);
    expect(await pending).toBeNull();
    expect(await cache.get('2', 'other.mp4', 5)).toBeNull();
    expect(render).toHaveBeenCalledOnce();
  });

  it('waits for a deferred thumbnail renderer and returns null silently when tools are missing', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const deferred = Promise.withResolvers<RenderThumbnail | null>();
    const cache = new ThumbnailCache(deferred.promise);
    const first = cache.get('1', 'clip.mp4', 5);
    deferred.resolve(null);
    expect(await first).toBeNull();
    expect(await cache.get('2', 'other.mp4', 5)).toBeNull();
    expect(warn).not.toHaveBeenCalled();
  });
});

describe('handleProtocols', () => {
  let dir: string;

  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), 'video-tool-protocols-'));
    writeFileSync(path.join(dir, 'index.html'), '<!doctype html>', 'utf8');
    writeFileSync(path.join(dir, 'main.js'), 'export {};', 'utf8');
    electron.handlers.clear();
    vi.clearAllMocks();
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  });

  it('serves app:// bundle assets with CSP on HTML and rejects foreign hosts', async () => {
    handleProtocols({
      rendererRoot: dir,
      queue: { get: () => undefined },
      library: { resolve: () => null },
      renderThumbnail: null,
    });
    const serveApp = electron.handlers.get('app')!;

    expect((await serveApp(new Request('app://other/index.html'))).status).toBe(403);

    electron.net.fetch.mockResolvedValueOnce(
      new Response('<!doctype html>', { headers: { 'Content-Type': 'text/html' } }),
    );
    const html = await serveApp(new Request('app://bundle/'));
    expect(html.status).toBe(200);
    expect(html.headers.get('Content-Security-Policy')).toBe(contentSecurityPolicy(null));
  });

  it('serves video thumbnails and audio tracks with HEAD, ranges, cache headers and abort handling', async () => {
    const trackFile = path.join(dir, 'song.mp3');
    writeFileSync(trackFile, 'abcdefghij');
    const renderThumbnail = vi.fn(() => Promise.resolve(new Uint8Array([1, 2, 3])));
    const item = {
      id: 'v1',
      path: path.join(dir, 'clip.mp4'),
      state: { kind: 'ready' },
      info: { durationSec: 10 },
    } as unknown as ReturnType<Parameters<typeof handleProtocols>[0]['queue']['get']>;
    const handle = handleProtocols({
      rendererRoot: dir,
      queue: { get: (id) => (id === 'v1' ? item : undefined) },
      library: { resolve: (id) => (id === 't1' ? trackFile : null) },
      renderThumbnail,
    });

    const serveThumb = electron.handlers.get(THUMBNAIL_SCHEME)!;
    expect((await serveThumb(new Request(thumbnailUrl('missing')))).status).toBe(404);
    const thumb = await serveThumb(new Request(thumbnailUrl('v1')));
    expect(thumb.status).toBe(200);
    expect(thumb.headers.get('Content-Type')).toBe('image/jpeg');
    expect(thumb.headers.get('Cache-Control')).toBe('private, max-age=31536000, immutable');

    handle.evictThumbnails(['v1']);
    expect((await serveThumb(new Request(thumbnailUrl('v1')))).status).toBe(200);
    expect(renderThumbnail).toHaveBeenCalledTimes(2);

    const abortedThumb = new AbortController();
    abortedThumb.abort();
    expect(
      (await serveThumb(new Request(thumbnailUrl('v1'), { signal: abortedThumb.signal }))).status,
    ).toBe(499);

    handle.dispose();
    expect((await serveThumb(new Request(thumbnailUrl('v1')))).status).toBe(404);

    const serveTrack = electron.handlers.get(TRACK_SCHEME)!;
    expect((await serveTrack(new Request(trackUrl('missing')))).status).toBe(404);
    const partial = await serveTrack(
      new Request(trackUrl('t1'), { headers: { Range: 'bytes=1-4' } }),
    );
    expect(partial.status).toBe(206);
    expect(partial.headers.get('Content-Type')).toBe('audio/mpeg');
    expect(partial.headers.get('Cache-Control')).toBe('private, no-cache');
    expect(await partial.text()).toBe('bcde');

    const head = await serveTrack(new Request(trackUrl('t1'), { method: 'HEAD' }));
    expect(head.status).toBe(200);
    expect(head.headers.get('Content-Length')).toBe('10');
    expect(head.body).toBeNull();
  });
});
