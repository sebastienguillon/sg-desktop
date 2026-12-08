import {
  contentSecurityPolicy as buildCsp,
  handleAppProtocol,
  IMMUTABLE_CACHE_HEADERS,
  registerSchemes as registerAppSchemes,
} from '@sg/electron-kit/main';
import { FRAME_FILE, POSTER_FILE, POSTER_SCHEME } from '@shared/desktop-api';
import { net, protocol } from 'electron';
import { stat } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const ABORTED = (): Response => new Response(null, { status: 499 });
const isAborted = (signal: AbortSignal): boolean => signal.aborted;

/**
 * Content Security Policy of the renderer. Posters come from the `poster:` scheme, which serves
 * files of this computer. The renderer reaches no website: lookups go through the worker.
 */
export function contentSecurityPolicy(devServer: string | null): string {
  return buildCsp({ devServer, imageSchemes: [POSTER_SCHEME] });
}

/** Must run before the app is ready. */
export function registerSchemes(): void {
  registerAppSchemes([{ scheme: POSTER_SCHEME }]);
}

export function handleProtocols(rendererRoot: string, postersDir: string, framesDir: string): void {
  handleAppProtocol(rendererRoot, contentSecurityPolicy(null));
  protocol.handle(POSTER_SCHEME, (request) => servePicture(request, postersDir, framesDir));
}

/**
 * The picture that `url` asks for: a poster (`poster://film/12.jpg?v=3`), or a frame taken from a
 * video file (`poster://frame/<content>.jpg`); `null` for another host or anything that is not the
 * name of one, a path out of their folders included.
 */
export function pictureOf(url: string): { readonly kind: 'poster' | 'frame'; file: string } | null {
  const address = URL.parse(url);
  const host = address?.host.toLowerCase();
  const file = address?.pathname.replace(/^\/+/, '') ?? '';
  if (host === 'frame') {
    return FRAME_FILE.test(file) ? { kind: 'frame', file } : null;
  }
  if (host === 'film') {
    return POSTER_FILE.test(file) ? { kind: 'poster', file } : null;
  }
  return null;
}

/**
 * Serves a poster from the folder of posters, or a frame from that of frames, with immutable
 * caching (URLs are versioned or content-hashed) and request cancellation.
 */
async function servePicture(
  request: Request,
  postersDir: string,
  framesDir: string,
): Promise<Response> {
  if (isAborted(request.signal)) {
    return ABORTED();
  }
  const picture = pictureOf(request.url);
  const target =
    picture === null
      ? null
      : path.join(picture.kind === 'frame' ? framesDir : postersDir, picture.file);
  if (target === null || !(await isFile(target))) {
    return new Response('Not found', { status: 404 });
  }
  if (isAborted(request.signal)) {
    return ABORTED();
  }
  try {
    const response = await net.fetch(pathToFileURL(target).toString(), { signal: request.signal });
    const headers = new Headers(response.headers);
    for (const [key, value] of Object.entries(IMMUTABLE_CACHE_HEADERS)) {
      headers.set(key, value);
    }
    return new Response(response.body, { status: response.status, headers });
  } catch {
    if (isAborted(request.signal)) {
      return ABORTED();
    }
    return new Response('Not found', { status: 404 });
  }
}

async function isFile(file: string): Promise<boolean> {
  try {
    return (await stat(file)).isFile();
  } catch {
    return false;
  }
}
