import type { BrowserWindowConstructorOptions } from 'electron';
import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { createMainWindow, isExternalPage } from './window';

type OpenHandler = (details: { readonly url: string }) => { readonly action: 'allow' | 'deny' };

/** Just what `createMainWindow` uses of a window; the last one made is kept. */
const electron = await vi.hoisted(async () => {
  const { EventEmitter } = await import('node:events');

  class FakeWindow extends EventEmitter {
    static last: FakeWindow | null = null;
    readonly options: BrowserWindowConstructorOptions;
    openHandler: OpenHandler | null = null;
    readonly webContents = Object.assign(new EventEmitter(), {
      setWindowOpenHandler: (handler: OpenHandler): void => {
        this.openHandler = handler;
      },
    });

    constructor(options: BrowserWindowConstructorOptions) {
      super();
      this.options = options;
      FakeWindow.last = this;
    }

    isVisible(): boolean {
      return false;
    }

    isMaximized(): boolean {
      return false;
    }

    isMinimized(): boolean {
      return false;
    }

    isFullScreen(): boolean {
      return false;
    }

    isDestroyed(): boolean {
      return false;
    }

    getBounds(): { x: number; y: number; width: number; height: number } {
      return { x: 0, y: 0, width: 1280, height: 820 };
    }

    getNormalBounds(): { x: number; y: number; width: number; height: number } {
      return { x: 0, y: 0, width: 1280, height: 820 };
    }

    show(): void {
      // Never shown.
    }

    maximize(): void {
      // Never maximized.
    }

    loadURL(): Promise<void> {
      return Promise.resolve();
    }
  }

  const workArea = { x: 0, y: 0, width: 1920, height: 1080 };
  return {
    FakeWindow,
    app: { quit: vi.fn() },
    dialog: { showMessageBox: vi.fn(() => Promise.resolve({ response: 0 })) },
    nativeTheme: { shouldUseDarkColors: false },
    screen: {
      getAllDisplays: () => [{ workArea }],
      getPrimaryDisplay: () => ({ workArea }),
    },
    openExternal: vi.fn(() => Promise.resolve()),
  };
});

vi.mock('electron', () => ({
  app: electron.app,
  BrowserWindow: electron.FakeWindow,
  dialog: electron.dialog,
  nativeTheme: electron.nativeTheme,
  screen: electron.screen,
  shell: { openExternal: electron.openExternal },
}));

/** The `--bg` token of the kit's sheet: its light and its dark value, in `light-dark()`. */
function tokenBackground(): {
  readonly light: string | undefined;
  readonly dark: string | undefined;
} {
  const sheet = readFileSync(
    new URL('../../../../packages/ui/src/tokens.css', import.meta.url),
    'utf8',
  );
  const [, light, dark] = /--bg:\s*light-dark\(\s*([^,\s]+)\s*,\s*([^)\s]+)\s*\)/.exec(sheet) ?? [];
  return { light: light?.toLowerCase(), dark: dark?.toLowerCase() };
}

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
      window.webContents.emit('will-navigate', { preventDefault }, target);
      return preventDefault.mock.calls.length === 0;
    };
    expect(navigate('app://bundle/index.html')).toBe(true);
    expect(navigate('https://www.themoviedb.org/movie/4120')).toBe(false);
    expect(navigate('file:///home/claire/film.mkv')).toBe(false);
    expect(navigate('data:text/html,<p>hi</p>')).toBe(false);
  });

  it("opens on the kit's --bg, in the light and in the dark scheme", () => {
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

  it('sets a window icon on Windows and Linux', () => {
    const window = open();
    if (process.platform === 'darwin') {
      expect(window.options.icon).toBeUndefined();
    } else {
      expect(typeof window.options.icon).toBe('string');
    }
  });
});
