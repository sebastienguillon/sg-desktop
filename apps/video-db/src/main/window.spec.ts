import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { createMainWindow, isExternalPage, originOf } from './window';

type OpenHandler = (details: { readonly url: string }) => { readonly action: 'allow' | 'deny' };
type NavigateListener = (event: { readonly preventDefault: () => void }, target: string) => void;

/** Just what `createMainWindow` uses of a window; the last one made is kept. */
const electron = vi.hoisted(() => {
  class FakeWindow {
    static last: FakeWindow | null = null;
    readonly options: { readonly backgroundColor?: string };
    openHandler: OpenHandler | null = null;
    willNavigate: NavigateListener | null = null;
    readonly webContents = {
      setWindowOpenHandler: (handler: OpenHandler): void => {
        this.openHandler = handler;
      },
      // Zooming listens here too (see zoom.ts).
      on: (name: string, listener: NavigateListener): void => {
        if (name === 'will-navigate') {
          this.willNavigate = listener;
        }
      },
    };

    constructor(options: { readonly backgroundColor?: string }) {
      this.options = options;
      FakeWindow.last = this;
    }

    once(): void {
      // Never shown.
    }

    loadURL(): Promise<void> {
      return Promise.resolve();
    }
  }
  return {
    FakeWindow,
    nativeTheme: { shouldUseDarkColors: false },
    openExternal: vi.fn(() => Promise.resolve()),
  };
});

vi.mock('electron', () => ({
  BrowserWindow: electron.FakeWindow,
  nativeTheme: electron.nativeTheme,
  shell: { openExternal: electron.openExternal },
}));

/** The renderer's `--bg` token in light and dark schemes, read from its stylesheet. */
function tokenBackground(): {
  readonly light: string | undefined;
  readonly dark: string | undefined;
} {
  const sheet = readFileSync(new URL('../renderer/styles.css', import.meta.url), 'utf8');
  const [lightPart, darkPart = ''] = sheet.split('@media (prefers-color-scheme: dark)');
  const bg = (part: string | undefined): string | undefined =>
    /--bg:\s*(#[0-9a-f]{6})/i.exec(part ?? '')?.[1]?.toLowerCase();
  return { light: bg(lightPart), dark: bg(darkPart) };
}

describe('originOf', () => {
  it('is the scheme and host of a URL, the port included', () => {
    expect(originOf('app://bundle/folders')).toBe('app://bundle');
    expect(originOf('http://localhost:4320/index.html?x=1#y')).toBe('http://localhost:4320');
    expect(originOf('APP://Bundle/')).toBe('app://bundle');
  });

  it('tells apart pages whose origin Node calls "null"', () => {
    expect(originOf('app://bundle/')).not.toBe(originOf('file:///C:/evil.html'));
    expect(originOf('app://bundle/')).not.toBe(originOf('data:text/html,<p>hi</p>'));
    expect(originOf('app://bundle/')).not.toBe(originOf('app://other/'));
  });

  it('is null for what is not a URL', () => {
    expect(originOf('not a url')).toBeNull();
    expect(originOf('')).toBeNull();
  });
});

describe('isExternalPage', () => {
  it('lets the browser open the TMDb and IMDb pages that the interface links to', () => {
    expect(isExternalPage('https://www.themoviedb.org/movie/4120')).toBe(true);
    expect(isExternalPage('https://www.themoviedb.org/tv/5200')).toBe(true);
    expect(isExternalPage('https://www.themoviedb.org/settings/api')).toBe(true);
    expect(isExternalPage('https://www.imdb.com/title/tt0104120/')).toBe(true);
  });

  it('opens no other page, on those domains or elsewhere', () => {
    for (const url of [
      'https://www.themoviedb.org/',
      'https://www.themoviedb.org/movie/',
      'https://www.themoviedb.org/movie/4120/edit',
      'https://www.themoviedb.org/movie/4120?tab=cast',
      'https://www.themoviedb.org/movie/4120#top',
      'https://www.themoviedb.org/movie/abc',
      'https://www.themoviedb.org/person/6101',
      'https://www.themoviedb.org/settings/api/keys',
      'https://www.imdb.com/',
      'https://www.imdb.com/title/tt0104120',
      'https://www.imdb.com/title/tt0104120/reviews',
      'https://www.imdb.com/name/nm0000001/',
      'http://www.themoviedb.org/movie/4120',
      'https://www.themoviedb.org.evil.example/movie/4120',
      'https://evil.example/?https://www.imdb.com/title/tt0104120/',
      'file:///C:/Windows/System32/calc.exe',
      'app://bundle/settings',
      'not a url',
    ]) {
      expect(isExternalPage(url), url).toBe(false);
    }
  });
});

describe('createMainWindow', () => {
  const open = (): InstanceType<typeof electron.FakeWindow> => {
    createMainWindow({ url: 'app://bundle/', preload: '/app/preload.cjs' });
    const window = electron.FakeWindow.last;
    if (window === null) {
      throw new Error('No window was made.');
    }
    return window;
  };

  it('opens the pages the interface links to in the default browser, and nothing else', () => {
    const window = open();
    for (const allowed of [
      'https://www.themoviedb.org/movie/4120',
      'https://www.themoviedb.org/tv/5200',
      'https://www.themoviedb.org/settings/api',
      'https://www.imdb.com/title/tt0104120/',
    ]) {
      electron.openExternal.mockClear();
      expect(window.openHandler?.({ url: allowed }), allowed).toEqual({ action: 'deny' });
      expect(electron.openExternal).toHaveBeenCalledExactlyOnceWith(allowed);
    }

    electron.openExternal.mockClear();
    for (const url of [
      'https://www.themoviedb.org/',
      'https://www.themoviedb.org/movie/4120?x=1',
      'https://www.imdb.com/title/tt0104120',
      'https://example.com/',
      'file:///C:/Windows/System32/calc.exe',
      'app://bundle/settings',
    ]) {
      expect(window.openHandler?.({ url }), url).toEqual({ action: 'deny' });
    }
    expect(electron.openExternal).not.toHaveBeenCalled();
  });

  it('never leaves the pages of the app', () => {
    const window = open();
    const navigate = (target: string): boolean => {
      const preventDefault = vi.fn();
      window.willNavigate?.({ preventDefault }, target);
      return preventDefault.mock.calls.length === 0;
    };
    expect(navigate('app://bundle/index.html')).toBe(true);
    expect(navigate('https://www.themoviedb.org/movie/4120')).toBe(false);
    expect(navigate('file:///home/claire/film.mkv')).toBe(false);
    expect(navigate('data:text/html,<p>hi</p>')).toBe(false);
  });

  it("opens on the renderer's --bg, in the light and in the dark scheme", () => {
    const sheet = tokenBackground();
    expect(sheet.light).toMatch(/^#[0-9a-f]{6}$/);
    expect(sheet.dark).toMatch(/^#[0-9a-f]{6}$/);
    try {
      electron.nativeTheme.shouldUseDarkColors = false;
      expect(open().options.backgroundColor?.toLowerCase()).toBe(sheet.light);
      electron.nativeTheme.shouldUseDarkColors = true;
      expect(open().options.backgroundColor?.toLowerCase()).toBe(sheet.dark);
    } finally {
      electron.nativeTheme.shouldUseDarkColors = false;
    }
  });
});
