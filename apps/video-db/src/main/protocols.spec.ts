import { frameUrl, POSTER_SCHEME, posterUrl } from '@shared/desktop-api';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { appFile, contentSecurityPolicy, handleProtocols, pictureOf } from './protocols';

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

// Electron is only there inside the app; what is tested here uses none of it.
vi.mock('electron', () => ({ net: electron.net, protocol: electron.protocol }));

const FRAME = '0123456789abcdef0123456789abcdef.jpg';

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

describe('pictureOf', () => {
  it('is the file that the address of a poster names', () => {
    expect(pictureOf(posterUrl('12.jpg', 1796024137712))).toEqual({
      kind: 'poster',
      file: '12.jpg',
    });
    expect(pictureOf('poster://film/7.webp')?.file).toBe('7.webp');
    expect(pictureOf('poster://film/7.png?v=0')?.file).toBe('7.png');
    expect(pictureOf('POSTER://Film/7.jpg')).toEqual({ kind: 'poster', file: '7.jpg' });
  });

  it('is the file that the address of a frame names', () => {
    expect(pictureOf(frameUrl(FRAME))).toEqual({ kind: 'frame', file: FRAME });
    // A frame is not a poster, nor the other way around.
    expect(pictureOf(`poster://film/${FRAME}`)).toBeNull();
    expect(pictureOf('poster://frame/12.jpg')).toBeNull();
  });

  it('is nothing for what is not the name of a picture, a way out of their folders least of all', () => {
    expect(pictureOf('poster://film/../catalog.db')).toBeNull();
    expect(pictureOf('poster://film/sub/12.jpg')).toBeNull();
    expect(pictureOf('poster://film/%2e%2e%2fcatalog.db')).toBeNull();
    expect(pictureOf('poster://film/12.jpg.exe')).toBeNull();
    expect(pictureOf('poster://film/lookup-key')).toBeNull();
    expect(pictureOf('poster://film/')).toBeNull();
    expect(pictureOf('poster://frame/../catalog.db')).toBeNull();
    expect(pictureOf(`poster://frame/sub/${FRAME}`)).toBeNull();
    expect(pictureOf('poster://other/12.jpg')).toBeNull();
    expect(pictureOf(`poster://other/${FRAME}`)).toBeNull();
    expect(pictureOf('not a url')).toBeNull();
  });
});

describe('contentSecurityPolicy', () => {
  it('lets the window show posters, and reach no website', () => {
    const policy = contentSecurityPolicy(null);

    expect(policy).toContain("img-src 'self' data: poster:");
    expect(policy).toContain("connect-src 'self';");
    expect(policy).not.toContain('http');
  });

  it('lets the window reach the development server it is loaded from, and nothing else', () => {
    expect(contentSecurityPolicy('http://localhost:4320')).toContain(
      "connect-src 'self' ws://localhost:4320;",
    );
  });
});

describe('handleProtocols', () => {
  let dir: string;
  let rendererRoot: string;
  let postersDir: string;
  let framesDir: string;

  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), 'video-db-protocols-'));
    rendererRoot = path.join(dir, 'renderer');
    postersDir = path.join(dir, 'posters');
    framesDir = path.join(dir, 'frames');
    mkdirSync(rendererRoot);
    mkdirSync(postersDir);
    mkdirSync(framesDir);
    writeFileSync(path.join(rendererRoot, 'index.html'), '<!doctype html>', 'utf8');
    writeFileSync(path.join(postersDir, '12.jpg'), 'poster-bytes');
    writeFileSync(path.join(framesDir, FRAME), 'frame-bytes');
    electron.handlers.clear();
    vi.clearAllMocks();
    handleProtocols(rendererRoot, postersDir, framesDir);
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it('serves app:// bundle HTML with CSP and refuses foreign hosts', async () => {
    const serveApp = electron.handlers.get('app')!;
    expect((await serveApp(new Request('app://other/index.html'))).status).toBe(403);

    electron.net.fetch.mockResolvedValueOnce(
      new Response('<!doctype html>', { headers: { 'Content-Type': 'text/html' } }),
    );
    const response = await serveApp(new Request('app://bundle/films'));
    expect(response.status).toBe(200);
    expect(response.headers.get('Content-Security-Policy')).toBe(contentSecurityPolicy(null));
  });

  it('serves existing posters and frames on poster:// and returns 404 otherwise', async () => {
    const servePicture = electron.handlers.get(POSTER_SCHEME)!;
    expect((await servePicture(new Request('poster://film/../catalog.db'))).status).toBe(404);
    expect((await servePicture(new Request('poster://film/999.jpg'))).status).toBe(404);

    electron.net.fetch.mockResolvedValueOnce(new Response('poster-bytes'));
    expect((await servePicture(new Request(posterUrl('12.jpg', 1)))).status).toBe(200);

    electron.net.fetch.mockResolvedValueOnce(new Response('frame-bytes'));
    expect((await servePicture(new Request(frameUrl(FRAME)))).status).toBe(200);
  });
});
