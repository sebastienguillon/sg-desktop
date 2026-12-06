import { FRAME_FILE, POSTER_FILE, POSTER_SCHEME } from '@shared/desktop-api';
import { net, protocol } from 'electron';
import { stat } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

/** Origin the production renderer is served from. */
export const APP_ORIGIN = 'app://bundle';

/**
 * Content Security Policy of the renderer. Component styles are injected at runtime, hence
 * `'unsafe-inline'` for styles only. Posters come from the `poster:` scheme, which serves files of
 * this computer. The renderer reaches no website: lookups go through the worker.
 */
export function contentSecurityPolicy(devServer: string | null): string {
  const connect = devServer === null ? "'self'" : `'self' ${devServer.replace(/^http/, 'ws')}`;
  return [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    `img-src 'self' data: ${POSTER_SCHEME}:`,
    "font-src 'self'",
    `connect-src ${connect}`,
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'none'",
    "frame-ancestors 'none'",
  ].join('; ');
}

/** Must run before the app is ready. */
export function registerSchemes(): void {
  protocol.registerSchemesAsPrivileged([
    {
      scheme: 'app',
      privileges: { standard: true, secure: true, supportFetchAPI: true, codeCache: true },
    },
    { scheme: POSTER_SCHEME, privileges: { standard: true, secure: true } },
  ]);
}

export function handleProtocols(rendererRoot: string, postersDir: string, framesDir: string): void {
  protocol.handle('app', (request) => serveApp(request, rendererRoot));
  protocol.handle(POSTER_SCHEME, (request) => servePicture(request, postersDir, framesDir));
}

/** Serves the built Angular app, falling back to `index.html` for client-side routes. */
async function serveApp(request: Request, root: string): Promise<Response> {
  const relative = path
    .normalize(decodeURIComponent(new URL(request.url).pathname))
    .replace(/^[/\\]+/, '');
  const file = path.join(root, relative);
  if (file !== root && !file.startsWith(root + path.sep)) {
    return new Response('Forbidden', { status: 403 });
  }
  const target = relative !== '' && (await isFile(file)) ? file : path.join(root, 'index.html');
  const response = await net.fetch(pathToFileURL(target).toString());
  if (!target.endsWith('.html')) {
    return response;
  }
  const headers = new Headers(response.headers);
  headers.set('Content-Security-Policy', contentSecurityPolicy(null));
  return new Response(response.body, { status: response.status, headers });
}

/**
 * The picture that `url` asks for: a poster (`poster://film/12.jpg?v=3`), or a frame taken from a
 * video file (`poster://frame/<content>.jpg`); `null` for anything that is not the name of one, a
 * path out of their folders included.
 */
export function pictureOf(url: string): { readonly kind: 'poster' | 'frame'; file: string } | null {
  const address = URL.parse(url);
  const file = address?.pathname.replace(/^\/+/, '') ?? '';
  if (address?.host === 'frame') {
    return FRAME_FILE.test(file) ? { kind: 'frame', file } : null;
  }
  return POSTER_FILE.test(file) ? { kind: 'poster', file } : null;
}

/** Serves a poster from the folder of posters, or a frame from that of frames, and nothing else. */
async function servePicture(
  request: Request,
  postersDir: string,
  framesDir: string,
): Promise<Response> {
  const picture = pictureOf(request.url);
  const target =
    picture === null
      ? null
      : path.join(picture.kind === 'frame' ? framesDir : postersDir, picture.file);
  if (target === null || !(await isFile(target))) {
    return new Response('Not found', { status: 404 });
  }
  return net.fetch(pathToFileURL(target).toString());
}

async function isFile(file: string): Promise<boolean> {
  try {
    return (await stat(file)).isFile();
  } catch {
    return false;
  }
}
