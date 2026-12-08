import type { WorkerHost } from '@sg/electron-kit/main';
import {
  contentSecurityPolicy as buildCsp,
  fileResponse,
  handleAppProtocol,
  IMMUTABLE_CACHE_HEADERS,
  registerSchemes as registerAppSchemes,
} from '@sg/electron-kit/main';
import { createLimiter, createLogger, errorMessage } from '@sg/electron-kit/shared';
import { THUMBNAIL_EDGE } from '@shared/model';
import type { ThumbnailSource, WorkerHostApi } from '@shared/worker-api';
import { nativeImage, net, protocol } from 'electron';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const log = createLogger('protocols');

/**
 * Content Security Policy of the renderer. Thumbnails come from `thumb:`, videos from `media:`.
 */
export function contentSecurityPolicy(devServer: string | null): string {
  return buildCsp({ devServer, imageSchemes: ['thumb'], mediaSchemes: ['media'] });
}

/** Must run before the app is ready. */
export function registerSchemes(): void {
  // `stream` lets the player start before the whole file is read, and seek with byte ranges.
  registerAppSchemes([{ scheme: 'thumb' }, { scheme: 'media', stream: true }]);
}

export function handleProtocols(worker: WorkerHost<WorkerHostApi>, rendererRoot: string): void {
  handleAppProtocol(rendererRoot, contentSecurityPolicy(null));
  protocol.handle('thumb', (request) => serveThumbnail(request, worker));
  protocol.handle('media', (request) => serveVideo(request, worker));
}

const NOT_FOUND = (): Response => new Response(null, { status: 404 });
const ABORTED = (): Response => new Response(null, { status: 499 });
const isAborted = (signal: AbortSignal): boolean => signal.aborted;

/** OS thumbnailers are heavy; a few at a time is plenty. */
const systemThumbnails = createLimiter(4);

/**
 * The file id in `<scheme>://file/<id>` URLs; `null` for another host, or an id that is not one.
 */
export function fileId(url: string): number | null {
  const parsed = URL.parse(url);
  if (parsed?.host.toLowerCase() !== 'file') {
    return null;
  }
  const id = Number(parsed.pathname.slice(1));
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

/** `thumb://file/<id>?v=<mtime>`: the version only busts the renderer's image cache. */
async function serveThumbnail(
  request: Request,
  worker: WorkerHost<WorkerHostApi>,
): Promise<Response> {
  if (isAborted(request.signal)) {
    return ABORTED();
  }
  const id = fileId(request.url);
  if (id === null) {
    return NOT_FOUND();
  }
  const source = await worker.call('thumbnail', id).catch((error: unknown): ThumbnailSource => {
    log.warn(`Thumbnail ${id} unavailable: ${errorMessage(error)}`);
    return { kind: 'none' };
  });
  if (isAborted(request.signal)) {
    return ABORTED();
  }
  switch (source.kind) {
    case 'file': {
      try {
        const response = await net.fetch(pathToFileURL(source.path).toString(), {
          signal: request.signal,
        });
        return new Response(response.body, {
          status: response.status,
          headers: { 'Content-Type': 'image/webp', ...IMMUTABLE_CACHE_HEADERS },
        });
      } catch (error) {
        if (isAborted(request.signal)) {
          return ABORTED();
        }
        log.warn(`Thumbnail ${id} file unreadable: ${errorMessage(error)}`);
        return NOT_FOUND();
      }
    }
    case 'system':
      return renderWithSystem(worker, id, source.sourcePath, request.signal);
    case 'none':
      return NOT_FOUND();
  }
}

const VIDEO_TYPES: Readonly<Record<string, string>> = {
  '.mp4': 'video/mp4',
  '.m4v': 'video/mp4',
  '.mov': 'video/quicktime',
  '.qt': 'video/quicktime',
  '.webm': 'video/webm',
  '.mkv': 'video/x-matroska',
};

/** `media://file/<id>?v=<mtime>`: an indexed video, never any other file. */
async function serveVideo(request: Request, worker: WorkerHost<WorkerHostApi>): Promise<Response> {
  if (isAborted(request.signal)) {
    return ABORTED();
  }
  const id = fileId(request.url);
  const file = id === null ? null : await worker.call('videoPath', id).catch(() => null);
  if (isAborted(request.signal)) {
    return ABORTED();
  }
  if (file === null) {
    return NOT_FOUND();
  }
  const type = VIDEO_TYPES[path.extname(file).toLowerCase()] ?? 'application/octet-stream';
  return fileResponse(file, request.headers.get('Range'), type, {
    method: request.method,
    signal: request.signal,
  });
}

/** QuickLook (macOS) / Shell thumbnails (Windows): HEIC, camera RAW, codecs ffmpeg lacks… */
async function renderWithSystem(
  worker: WorkerHost<WorkerHostApi>,
  id: number,
  sourcePath: string,
  signal: AbortSignal,
): Promise<Response> {
  if (isAborted(signal)) {
    return ABORTED();
  }
  const png = await systemThumbnails(async () => {
    if (isAborted(signal)) {
      return null;
    }
    try {
      const image = await nativeImage.createThumbnailFromPath(sourcePath, {
        width: THUMBNAIL_EDGE,
        height: THUMBNAIL_EDGE,
      });
      return image.isEmpty() ? null : new Uint8Array(image.toPNG());
    } catch {
      return null;
    }
  });
  if (isAborted(signal) && png === null) {
    return ABORTED();
  }
  await worker.call('storeThumbnail', id, png).catch(() => null);
  return png
    ? new Response(png, { headers: { 'Content-Type': 'image/png', ...IMMUTABLE_CACHE_HEADERS } })
    : NOT_FOUND();
}
