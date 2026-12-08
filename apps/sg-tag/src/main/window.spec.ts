import { FFMPEG_DOWNLOAD_PAGE, FFMPEG_RELEASES_URL } from '@shared/ffmpeg-version';
import type { BrowserWindowConstructorOptions } from 'electron';
import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { createMainWindow } from './window';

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
      return { x: 0, y: 0, width: 1440, height: 900 };
    }

    getNormalBounds(): { x: number; y: number; width: number; height: number } {
      return { x: 0, y: 0, width: 1440, height: 900 };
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

describe('createMainWindow', () => {
  const open = (): InstanceType<typeof electron.FakeWindow> => {
    createMainWindow({ url: 'app://bundle/', preload: '/app/preload.cjs' });
    const window = electron.FakeWindow.last;
    if (window === null) {
      throw new Error('No window was made.');
    }
    return window;
  };

  it('opens the page the interface links to in the default browser, and nothing else', () => {
    const window = open();
    electron.openExternal.mockClear();
    expect(window.openHandler?.({ url: FFMPEG_DOWNLOAD_PAGE })).toEqual({ action: 'deny' });
    expect(electron.openExternal).toHaveBeenCalledExactlyOnceWith(FFMPEG_DOWNLOAD_PAGE);

    electron.openExternal.mockClear();
    for (const url of [
      `${FFMPEG_DOWNLOAD_PAGE}#build-windows`,
      FFMPEG_RELEASES_URL,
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
    expect(navigate(FFMPEG_DOWNLOAD_PAGE)).toBe(false);
    expect(navigate('file:///home/alex/photo.jpg')).toBe(false);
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
});
