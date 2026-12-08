import { net, protocol } from 'electron';
import { stat } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

/** Origin the production renderer is served from. */
export const APP_ORIGIN = 'app://bundle';

/**
 * Cache-Control headers for versioned or content-hashed local media schemes (`thumb://`,
 * `poster://`…).
 */
export const IMMUTABLE_CACHE_HEADERS: Readonly<Record<string, string>> = {
  'Cache-Control': 'private, max-age=31536000, immutable',
};

/** App-specific custom protocol scheme registered alongside `app://`. */
export interface ExtraScheme {
  readonly scheme: string;
  /** Enables streaming and byte-range seeking for `<video>` and `<audio>` elements. */
  readonly stream?: boolean;
}

/** Options for `contentSecurityPolicy`. */
export interface ContentSecurityPolicyOptions {
  /** Dev server URL (e.g. `http://localhost:4317`) whose WebSocket is allowed in `connect-src`, or `null` in production. */
  readonly devServer?: string | null;
  /** Custom schemes allowed in `img-src` alongside `'self'` and `data:` (e.g. `['thumb']`, `['poster']`). */
  readonly imageSchemes?: readonly string[];
  /** Optional custom schemes allowed in `media-src` (e.g. `['media']`, `['track']`). Omitted when empty. */
  readonly mediaSchemes?: readonly string[];
}

/**
 * Content Security Policy of the renderer. Angular injects component styles at runtime, hence
 * `'unsafe-inline'` for `style-src` only. Custom image and optional media schemes are declared by
 * each app; in development, `connect-src` additionally permits the dev server's WebSocket.
 */
export function contentSecurityPolicy({
  devServer = null,
  imageSchemes = [],
  mediaSchemes = [],
}: ContentSecurityPolicyOptions = {}): string {
  const connect =
    devServer === null
      ? "'self'"
      : `'self' ${devServer.replace(/\/+$/, '').replace(/^http/, 'ws')}`;
  const images = ["'self'", 'data:', ...imageSchemes.map(formatScheme)].join(' ');
  const directives = [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    `img-src ${images}`,
    ...(mediaSchemes.length > 0 ? [`media-src ${mediaSchemes.map(formatScheme).join(' ')}`] : []),
    "font-src 'self'",
    `connect-src ${connect}`,
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'none'",
    "frame-ancestors 'none'",
  ];
  return directives.join('; ');
}

/**
 * Registers the privileged `app://` scheme for the production renderer bundle plus any
 * app-specific local media schemes. Must run before `app.whenReady()`.
 */
export function registerSchemes(extra: readonly ExtraScheme[] = []): void {
  protocol.registerSchemesAsPrivileged([
    {
      scheme: 'app',
      privileges: { standard: true, secure: true, supportFetchAPI: true, codeCache: true },
    },
    ...extra.map(({ scheme, stream }) => ({
      scheme,
      privileges: {
        standard: true,
        secure: true,
        ...(stream === true ? { stream: true } : {}),
      },
    })),
  ]);
}

/**
 * The file below `root` that an `app://bundle/…` URL names; `null` for another host, or a path
 * that would escape `root`.
 */
export function appFile(url: string, root: string): string | null {
  const parsed = URL.parse(url);
  if (parsed?.host.toLowerCase() !== 'bundle') {
    return null;
  }
  let pathname: string;
  try {
    pathname = decodeURIComponent(parsed.pathname);
  } catch {
    return null;
  }
  const file = path.join(root, path.normalize(pathname).replace(/^[/\\]+/, ''));
  return file === root || file.startsWith(root + path.sep) ? file : null;
}

/**
 * Serves the built Angular app from `root`, falling back to `index.html` for client-side routes,
 * attaching `csp` on HTML documents, and propagating `request.signal` cancellation.
 */
export async function serveApp(request: Request, root: string, csp: string): Promise<Response> {
  if (isAborted(request.signal)) {
    return new Response(null, { status: 499 });
  }
  const file = appFile(request.url, root);
  if (file === null) {
    return new Response('Forbidden', { status: 403 });
  }
  const target =
    file !== root && (await isRegularFile(file)) ? file : path.join(root, 'index.html');
  if (isAborted(request.signal)) {
    return new Response(null, { status: 499 });
  }
  let response: Response;
  try {
    response = await net.fetch(pathToFileURL(target).toString(), { signal: request.signal });
  } catch (error) {
    if (isAborted(request.signal)) {
      return new Response(null, { status: 499 });
    }
    throw error;
  }
  if (!target.endsWith('.html')) {
    return response;
  }
  const headers = new Headers(response.headers);
  headers.set('Content-Security-Policy', csp);
  return new Response(response.body, { status: response.status, headers });
}

/** Registers the `app://` protocol handler serving `rendererRoot` with `csp`. */
export function handleAppProtocol(rendererRoot: string, csp: string): void {
  protocol.handle('app', (request) => serveApp(request, rendererRoot, csp));
}

function isAborted(signal: AbortSignal): boolean {
  return signal.aborted;
}

function formatScheme(scheme: string): string {
  return scheme.endsWith(':') ? scheme : `${scheme}:`;
}

async function isRegularFile(file: string): Promise<boolean> {
  try {
    return (await stat(file)).isFile();
  } catch {
    return false;
  }
}
