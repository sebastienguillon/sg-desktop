import {
  contentSecurityPolicy as buildCsp,
  fileResponse,
  handleAppProtocol,
  IMMUTABLE_CACHE_HEADERS,
  registerSchemes as registerAppSchemes,
} from '@sg/electron-kit/main';
import { createLogger } from '@sg/electron-kit/shared';
import { THUMBNAIL_SCHEME, TRACK_SCHEME } from '@shared/desktop-api';
import { protocol } from 'electron';
import type { AudioLibrary } from './audio-library';
import type { Queue } from './queue';
import { extensionOf } from './video-files';

const log = createLogger('protocols');

/** Hosts of the `thumbnailUrl()` and `trackUrl()` URLs. */
export const THUMBNAIL_HOST = 'video';
export const TRACK_HOST = 'audio';

/**
 * Content Security Policy of the renderer. Thumbnails come from `thumb:`, audio previews from
 * `track:`.
 */
export function contentSecurityPolicy(devServer: string | null): string {
  return buildCsp({
    devServer,
    imageSchemes: [THUMBNAIL_SCHEME],
    mediaSchemes: [TRACK_SCHEME],
  });
}

/** Must run before the app is ready. */
export function registerSchemes(): void {
  // `stream` lets a preview start before the whole file is read, and seek with byte ranges.
  registerAppSchemes([{ scheme: THUMBNAIL_SCHEME }, { scheme: TRACK_SCHEME, stream: true }]);
}

/** A JPEG still of a video; rejects when there is none or when `signal` aborts. */
export type RenderThumbnail = (
  file: string,
  durationSec: number | null,
  signal?: AbortSignal,
) => Promise<Uint8Array>;

export interface ProtocolServices {
  /** The built Angular app (`dist/renderer/browser`). */
  readonly rendererRoot: string;
  readonly queue: Pick<Queue, 'list'>;
  readonly library: Pick<AudioLibrary, 'resolve'>;
  /** `null` without ffmpeg: no thumbnails. */
  readonly renderThumbnail: RenderThumbnail | null;
}

export function handleProtocols({
  rendererRoot,
  queue,
  library,
  renderThumbnail,
}: ProtocolServices): void {
  const thumbnails = renderThumbnail === null ? null : new ThumbnailCache(renderThumbnail);
  handleAppProtocol(rendererRoot, contentSecurityPolicy(null));
  protocol.handle(THUMBNAIL_SCHEME, (request) => serveThumbnail(request, queue, thumbnails));
  protocol.handle(TRACK_SCHEME, (request) => serveTrack(request, library));
}

/**
 * The id of a `<scheme>://<host>/<id>` URL, decoded; `null` when the URL has another shape. The
 * id is only ever looked up, never used as a path.
 */
export function resourceId(url: string, scheme: string, host: string): string | null {
  const parsed = URL.parse(url);
  if (parsed?.protocol !== `${scheme}:` || parsed.host.toLowerCase() !== host) {
    return null;
  }
  const segment = parsed.pathname.slice(1);
  if (segment === '' || segment.includes('/')) {
    return null;
  }
  try {
    return decodeURIComponent(segment);
  } catch {
    return null;
  }
}

const NOT_FOUND = (): Response =>
  new Response(null, { status: 404, headers: { 'Cache-Control': 'no-store' } });
const ABORTED = (): Response => new Response(null, { status: 499 });
const isAborted = (signal: AbortSignal | undefined): boolean => signal?.aborted === true;

/** `thumb://video/<item id>`: a still of a video of the list, never of any other file. */
async function serveThumbnail(
  request: Request,
  queue: Pick<Queue, 'list'>,
  thumbnails: ThumbnailCache | null,
): Promise<Response> {
  if (isAborted(request.signal)) {
    return ABORTED();
  }
  const id = resourceId(request.url, THUMBNAIL_SCHEME, THUMBNAIL_HOST);
  const item = id === null ? undefined : queue.list().find((entry) => entry.id === id);
  if (thumbnails === null || item === undefined || item.state.kind === 'unsupported') {
    return NOT_FOUND();
  }
  const durationSec = item.info?.durationSec ?? null;
  const jpeg = await thumbnails.get(item.id, item.path, durationSec, request.signal);
  if (isAborted(request.signal)) {
    return ABORTED();
  }
  return jpeg === null
    ? NOT_FOUND()
    : new Response(jpeg, {
        headers: {
          'Content-Type': 'image/jpeg',
          // An item keeps its id and file for as long as it is listed. A still taken before the
          // duration was known (near the start, while probing) is worth asking for again.
          ...(durationSec === null
            ? { 'Cache-Control': 'private, no-cache' }
            : IMMUTABLE_CACHE_HEADERS),
        },
      });
}

const AUDIO_TYPES: Readonly<Record<string, string>> = {
  mp3: 'audio/mpeg',
  m4a: 'audio/mp4',
  aac: 'audio/mp4',
  wav: 'audio/wav',
  flac: 'audio/flac',
  ogg: 'audio/ogg',
  oga: 'audio/ogg',
  opus: 'audio/ogg',
  aif: 'audio/aiff',
  aiff: 'audio/aiff',
  wma: 'audio/x-ms-wma',
};

export function audioContentType(file: string): string {
  return AUDIO_TYPES[extensionOf(file)] ?? 'application/octet-stream';
}

/** `track://audio/<track id>`: a file of the audio list, never any other file. */
function serveTrack(request: Request, library: Pick<AudioLibrary, 'resolve'>): Promise<Response> {
  if (request.signal.aborted) {
    return Promise.resolve(ABORTED());
  }
  const id = resourceId(request.url, TRACK_SCHEME, TRACK_HOST);
  const file = id === null ? null : library.resolve(id);
  return file === null
    ? Promise.resolve(NOT_FOUND())
    : fileResponse(file, request.headers.get('Range'), audioContentType(file), {
        method: request.method,
        signal: request.signal,
        headers: { 'Cache-Control': 'private, no-cache' },
      });
}

/** Rough memory cost of an entry besides its bytes, so that cached failures count too. */
const ENTRY_OVERHEAD = 256;

interface PendingThumbnail {
  readonly controller: AbortController;
  readonly promise: Promise<Uint8Array | null>;
  waiters: number;
}

/**
 * Thumbnails rendered on demand: a few ffmpeg runs at a time, one per video however many times it
 * is asked for, and the latest results kept in memory (failures too, as asking again would fail
 * again), least recently used dropped first beyond `maxBytes`. Aborts an in-flight render once
 * every caller awaiting it has canceled, without caching the cancellation as a failure.
 */
export class ThumbnailCache {
  private readonly render: RenderThumbnail;
  private readonly maxBytes: number;
  private readonly limit: <T>(task: () => Promise<T>) => Promise<T>;
  /** Least recently used first. */
  private readonly entries = new Map<string, Uint8Array | null>();
  private readonly pending = new Map<string, PendingThumbnail>();
  private bytes = 0;

  constructor(render: RenderThumbnail, { maxBytes = 32 * 1024 * 1024, concurrency = 2 } = {}) {
    this.render = render;
    this.maxBytes = maxBytes;
    this.limit = createLimiter(concurrency);
  }

  /** The still of item `id`; `null` when it cannot be rendered or `signal` is aborted. */
  get(
    id: string,
    file: string,
    durationSec: number | null,
    signal?: AbortSignal,
  ): Promise<Uint8Array | null> {
    // Once the duration is known, a better still can be taken than the one rendered before.
    const key = `${id}\n${file}\n${durationSec ?? ''}`;
    const cached = this.entries.get(key);
    if (cached !== undefined) {
      this.entries.delete(key);
      this.entries.set(key, cached);
      return Promise.resolve(cached);
    }
    if (isAborted(signal)) {
      return Promise.resolve(null);
    }
    let pending = this.pending.get(key);
    if (pending === undefined) {
      const controller = new AbortController();
      const promise = this.limit(async () => {
        if (controller.signal.aborted) {
          return null;
        }
        return this.render(file, durationSec, controller.signal);
      })
        .catch((error: unknown) => {
          if (!controller.signal.aborted) {
            log.warn(`No thumbnail for ${file}:`, error instanceof Error ? error.message : error);
          }
          return null;
        })
        .then((jpeg) => {
          if (this.pending.get(key)?.controller === controller) {
            this.pending.delete(key);
          }
          if (!controller.signal.aborted) {
            this.store(key, jpeg);
          }
          return jpeg;
        });
      pending = { controller, promise, waiters: 0 };
      this.pending.set(key, pending);
    }
    const entry = pending;
    entry.waiters++;
    if (signal === undefined) {
      return entry.promise;
    }
    return new Promise<Uint8Array | null>((resolve) => {
      let settled = false;
      const onAbort = (): void => {
        if (settled) {
          return;
        }
        settled = true;
        entry.waiters--;
        if (entry.waiters === 0) {
          if (this.pending.get(key) === entry) {
            this.pending.delete(key);
          }
          entry.controller.abort();
        }
        resolve(null);
      };
      signal.addEventListener('abort', onAbort, { once: true });
      void entry.promise.then((jpeg) => {
        if (settled) {
          return;
        }
        settled = true;
        signal.removeEventListener('abort', onAbort);
        resolve(jpeg);
      });
    });
  }

  private store(key: string, jpeg: Uint8Array | null): void {
    if (sizeOf(jpeg) > this.maxBytes) {
      return;
    }
    this.entries.set(key, jpeg);
    this.bytes += sizeOf(jpeg);
    for (const [oldest, value] of this.entries) {
      if (this.bytes <= this.maxBytes) {
        break;
      }
      this.entries.delete(oldest);
      this.bytes -= sizeOf(value);
    }
  }
}

function sizeOf(jpeg: Uint8Array | null): number {
  return ENTRY_OVERHEAD + (jpeg?.byteLength ?? 0);
}

/** Returns a function that runs at most `concurrency` tasks at once, the others waiting in order. */
function createLimiter(concurrency: number): <T>(task: () => Promise<T>) => Promise<T> {
  let active = 0;
  const waiting: (() => void)[] = [];
  // A finishing task hands its slot straight to the next waiter, so newcomers cannot overtake it.
  const release = (): void => {
    const next = waiting.shift();
    if (next) {
      next();
    } else {
      active--;
    }
  };
  return async <T>(task: () => Promise<T>): Promise<T> => {
    if (active < concurrency) {
      active++;
    } else {
      await new Promise<void>((resolve) => waiting.push(resolve));
    }
    try {
      return await task();
    } finally {
      release();
    }
  };
}
