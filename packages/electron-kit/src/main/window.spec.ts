import type {
  BrowserWindow,
  BrowserWindowConstructorOptions,
  WindowSessionEndEvent,
} from 'electron';
import { EventEmitter } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MainWindowOptions } from './window';
import { createMainWindow, guardSessionEnd } from './window';
import { readWindowState, WINDOW_STATE_FILE, writeWindowStateSync } from './window-bounds';

type OpenHandler = (details: { readonly url: string }) => { readonly action: 'allow' | 'deny' };

const electron = await vi.hoisted(async () => {
  const { EventEmitter: BaseEmitter } = await import('node:events');

  class FakeWindow extends BaseEmitter {
    static last: FakeWindow | null = null;
    readonly options: BrowserWindowConstructorOptions;
    openHandler: OpenHandler | null = null;
    visible = false;
    maximized = false;
    destroyed = false;
    bounds = { x: 100, y: 100, width: 1200, height: 800 };
    readonly show = vi.fn(() => {
      this.visible = true;
    });
    readonly maximize = vi.fn(() => {
      this.maximized = true;
      this.emit('maximize');
    });
    readonly loadURL = vi.fn((_url: string) => Promise.resolve());
    factor = 1;
    readonly setWindowButtonPosition = vi.fn();
    readonly executeJavaScript = vi.fn((_code: string) => Promise.resolve());
    readonly webContents = Object.assign(new BaseEmitter(), {
      setWindowOpenHandler: (handler: OpenHandler): void => {
        this.openHandler = handler;
      },
      getZoomFactor: (): number => this.factor,
      setZoomFactor: (next: number): void => {
        this.factor = next;
      },
      executeJavaScript: (code: string): Promise<void> => this.executeJavaScript(code),
    });

    constructor(options: BrowserWindowConstructorOptions) {
      super();
      this.options = options;
      this.bounds = {
        x: options.x ?? 100,
        y: options.y ?? 100,
        width: options.width ?? 1200,
        height: options.height ?? 800,
      };
      FakeWindow.last = this;
    }

    isVisible(): boolean {
      return this.visible;
    }

    isMaximized(): boolean {
      return this.maximized;
    }

    isMinimized(): boolean {
      return false;
    }

    isFullScreen(): boolean {
      return false;
    }

    isDestroyed(): boolean {
      return this.destroyed;
    }

    getBounds(): { x: number; y: number; width: number; height: number } {
      return this.bounds;
    }

    getNormalBounds(): { x: number; y: number; width: number; height: number } {
      return this.bounds;
    }
  }

  const workArea = { x: 0, y: 0, width: 1920, height: 1040 };
  return {
    FakeWindow,
    app: { quit: vi.fn() },
    dialog: { showMessageBox: vi.fn(() => Promise.resolve({ response: 0 })) },
    nativeTheme: { shouldUseDarkColors: false },
    screen: {
      getAllDisplays: vi.fn(() => [{ workArea }]),
      getPrimaryDisplay: vi.fn(() => ({ workArea })),
    },
    shell: { openExternal: vi.fn(() => Promise.resolve()) },
  };
});

vi.mock('electron', () => ({
  app: electron.app,
  BrowserWindow: electron.FakeWindow,
  dialog: electron.dialog,
  nativeTheme: electron.nativeTheme,
  screen: electron.screen,
  shell: electron.shell,
}));

const BASE_OPTIONS: MainWindowOptions = {
  url: 'app://bundle/',
  preload: '/app/preload.cjs',
  title: 'Example App',
  size: { width: 1200, height: 800, minWidth: 720, minHeight: 480 },
  isExternalPage: (target) => target === 'https://example.org/docs',
};

const flushMicrotasks = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

describe('createMainWindow', () => {
  let dir: string;

  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), 'electron-kit-window-'));
    electron.FakeWindow.last = null;
    electron.nativeTheme.shouldUseDarkColors = false;
    vi.clearAllMocks();
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
    vi.restoreAllMocks();
  });

  const open = (
    overrides: Partial<MainWindowOptions> = {},
  ): InstanceType<typeof electron.FakeWindow> => {
    createMainWindow({ ...BASE_OPTIONS, ...overrides });
    const win = electron.FakeWindow.last;
    if (win === null) {
      throw new Error('No window was created.');
    }
    return win;
  };

  it('sets hardened webPreferences, theme background, and platform chrome', () => {
    const win32 = open({ platform: 'win32', icon: '/app/icon.ico' });
    expect(win32.options).toMatchObject({
      width: 1200,
      height: 800,
      minWidth: 720,
      minHeight: 480,
      show: false,
      title: 'Example App',
      backgroundColor: '#f6f6f7',
      autoHideMenuBar: true,
      icon: '/app/icon.ico',
      webPreferences: {
        preload: '/app/preload.cjs',
        contextIsolation: true,
        sandbox: true,
        nodeIntegration: false,
        spellcheck: false,
      },
    });

    electron.nativeTheme.shouldUseDarkColors = true;
    const darwin = open({ platform: 'darwin', icon: '/app/icon.ico' });
    expect(darwin.options.backgroundColor).toBe('#141518');
    expect(darwin.options.titleBarStyle).toBe('hiddenInset');
    expect(darwin.options.trafficLightPosition).toEqual({ x: 16, y: 18 });
    expect(darwin.options.icon).toBeUndefined();
  });

  it('rejects an invalid initial URL before creating a window', () => {
    expect(() => createMainWindow({ ...BASE_OPTIONS, url: 'not a url' })).toThrow(
      'Not a URL: not a url',
    );
    expect(electron.FakeWindow.last).toBeNull();
  });

  it('denies window.open and opens only allowlisted URLs externally', () => {
    const win = open();
    expect(win.openHandler?.({ url: 'https://example.org/docs' })).toEqual({ action: 'deny' });
    expect(electron.shell.openExternal).toHaveBeenCalledExactlyOnceWith('https://example.org/docs');

    electron.shell.openExternal.mockClear();
    for (const url of [
      'https://example.org/docs/extra',
      'file:///C:/Windows/win.ini',
      'app://bundle/settings',
    ]) {
      expect(win.openHandler?.({ url }), url).toEqual({ action: 'deny' });
    }
    expect(electron.shell.openExternal).not.toHaveBeenCalled();
  });

  it('blocks navigation and redirects away from the app origin', () => {
    const win = open();
    const check = (eventName: 'will-navigate' | 'will-redirect', target: string): boolean => {
      const preventDefault = vi.fn();
      win.webContents.emit(eventName, { preventDefault }, target);
      return preventDefault.mock.calls.length === 0;
    };

    expect(check('will-navigate', 'app://bundle/settings')).toBe(true);
    expect(check('will-navigate', 'https://example.org/docs')).toBe(false);
    expect(check('will-navigate', 'file:///home/alex/clip.mp4')).toBe(false);
    expect(check('will-redirect', 'app://bundle/home')).toBe(true);
    expect(check('will-redirect', 'https://evil.example/')).toBe(false);
  });

  it('wires zoom shortcuts, wheel zoom, and macOS title-bar fit onto the window', () => {
    const win = open({ platform: 'win32' });
    const preventDefault = vi.fn();
    win.webContents.emit(
      'before-input-event',
      { preventDefault },
      { type: 'keyDown', key: '=', code: 'Equal', control: true, meta: false, alt: false },
    );
    expect(preventDefault).toHaveBeenCalledOnce();
    expect(win.factor).toBe(1.1);

    win.webContents.emit('zoom-changed', {}, 'out');
    expect(win.factor).toBe(1);

    const mac = open({ platform: 'darwin' });
    mac.factor = 1.25;
    mac.webContents.emit('dom-ready');
    expect(mac.setWindowButtonPosition).toHaveBeenCalledOnce();
    expect(mac.executeJavaScript).toHaveBeenCalledWith(
      "document.documentElement.style.setProperty('--zoom', '1.25')",
    );
  });

  it('restores persisted bounds clamped to workArea, maximizes on ready-to-show, and saves on close', () => {
    const stateFile = path.join(dir, WINDOW_STATE_FILE);
    writeWindowStateSync(stateFile, {
      bounds: { x: 2500, y: 90, width: 1100, height: 700 },
      maximized: true,
    });

    const win = open({ stateFile });
    expect(win.options.x).toBe(820);
    expect(win.options.y).toBe(90);
    expect(win.options.width).toBe(1100);
    expect(win.options.height).toBe(700);
    expect(win.maximize).not.toHaveBeenCalled();

    win.emit('ready-to-show');
    expect(win.maximize).toHaveBeenCalledOnce();
    expect(win.show).toHaveBeenCalledOnce();

    win.emit('close');
    expect(readWindowState(stateFile)).toEqual({
      bounds: { x: 820, y: 90, width: 1100, height: 700 },
      maximized: true,
    });
  });

  it('reveals the window and prompts to reload or quit on main-frame load failures', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const onQuit = vi.fn();
    const win = open({ onQuit });
    win.loadURL.mockClear();

    // Subframe errors and ERR_ABORTED (-3) are ignored.
    win.webContents.emit(
      'did-fail-load',
      {},
      -106,
      'ERR_INTERNET_DISCONNECTED',
      'app://bundle/',
      false,
    );
    win.webContents.emit('did-fail-load', {}, -3, 'ERR_ABORTED', 'app://bundle/', true);
    expect(electron.dialog.showMessageBox).not.toHaveBeenCalled();

    // Main-frame failure reveals the hidden window and reloads on Reload (0).
    electron.dialog.showMessageBox.mockResolvedValueOnce({ response: 0 });
    win.webContents.emit('did-fail-load', {}, -6, 'ERR_FILE_NOT_FOUND', 'app://bundle/', true);
    expect(win.show).toHaveBeenCalledOnce();
    expect(electron.dialog.showMessageBox).toHaveBeenCalledWith(
      win,
      expect.objectContaining({
        type: 'error',
        message: 'Cannot load Example App.',
        buttons: ['Reload', 'Quit'],
      }),
    );
    await flushMicrotasks();
    expect(win.loadURL).toHaveBeenCalledExactlyOnceWith('app://bundle/');
    expect(onQuit).not.toHaveBeenCalled();

    // Choosing Quit (1) calls onQuit.
    electron.dialog.showMessageBox.mockResolvedValueOnce({ response: 1 });
    win.webContents.emit('did-fail-load', {}, -6, 'ERR_FILE_NOT_FOUND', 'app://bundle/', true);
    await flushMicrotasks();
    expect(onQuit).toHaveBeenCalledOnce();
  });

  it('auto-reloads once on renderer crash, then prompts on repeated crash or launch failure', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const onQuit = vi.fn();
    const win = open({ onQuit });
    win.loadURL.mockClear();

    // Clean exit does nothing.
    win.webContents.emit('render-process-gone', {}, { reason: 'clean-exit', exitCode: 0 });
    expect(win.loadURL).not.toHaveBeenCalled();
    expect(electron.dialog.showMessageBox).not.toHaveBeenCalled();

    // First crash auto-reloads immediately without a modal dialog.
    win.webContents.emit('render-process-gone', {}, { reason: 'crashed', exitCode: 1 });
    expect(win.loadURL).toHaveBeenCalledExactlyOnceWith('app://bundle/');
    expect(electron.dialog.showMessageBox).not.toHaveBeenCalled();

    // Second crash within the loop window prompts the user.
    win.loadURL.mockClear();
    electron.dialog.showMessageBox.mockResolvedValueOnce({ response: 0 });
    win.webContents.emit('render-process-gone', {}, { reason: 'oom', exitCode: 9 });
    expect(electron.dialog.showMessageBox).toHaveBeenCalledWith(
      win,
      expect.objectContaining({
        type: 'error',
        message: 'Cannot keep Example App running.',
        buttons: ['Reload', 'Quit'],
      }),
    );
    await flushMicrotasks();
    expect(win.loadURL).toHaveBeenCalledExactlyOnceWith('app://bundle/');

    // launch-failed prompts immediately instead of looping.
    electron.dialog.showMessageBox.mockResolvedValueOnce({ response: 1 });
    win.webContents.emit('render-process-gone', {}, { reason: 'launch-failed', exitCode: 1 });
    await flushMicrotasks();
    expect(onQuit).toHaveBeenCalledOnce();
  });

  it('prompts to wait, reload or quit when the window becomes unresponsive', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    vi.spyOn(console, 'info').mockImplementation(() => undefined);
    const onQuit = vi.fn();
    const win = open({ onQuit });
    win.loadURL.mockClear();

    electron.dialog.showMessageBox.mockResolvedValueOnce({ response: 0 });
    win.emit('unresponsive');
    await flushMicrotasks();
    expect(win.loadURL).not.toHaveBeenCalled();
    expect(onQuit).not.toHaveBeenCalled();

    electron.dialog.showMessageBox.mockResolvedValueOnce({ response: 1 });
    win.emit('unresponsive');
    await flushMicrotasks();
    expect(win.loadURL).toHaveBeenCalledExactlyOnceWith('app://bundle/');

    electron.dialog.showMessageBox.mockResolvedValueOnce({ response: 2 });
    win.emit('unresponsive');
    await flushMicrotasks();
    expect(onQuit).toHaveBeenCalledOnce();

    win.emit('responsive');
  });

  it('keeps the window hidden and skips recovery dialogs when show and recovery are false', () => {
    const win = open({ show: false, recovery: false });
    win.loadURL.mockClear();

    win.emit('ready-to-show');
    expect(win.show).not.toHaveBeenCalled();
    expect(win.maximize).not.toHaveBeenCalled();

    win.webContents.emit('did-fail-load', {}, -6, 'ERR_FILE_NOT_FOUND', 'app://bundle/', true);
    win.webContents.emit('render-process-gone', {}, { reason: 'launch-failed', exitCode: 1 });
    expect(electron.dialog.showMessageBox).not.toHaveBeenCalled();
    expect(win.loadURL).not.toHaveBeenCalled();
  });
});

describe('guardSessionEnd', () => {
  it('asks Windows to wait while busy, then runs end when the session ends', () => {
    const win = new EventEmitter();
    let busy = true;
    const end = vi.fn();
    guardSessionEnd(win as unknown as BrowserWindow, { busy: () => busy, end });

    const emit = (name: 'query-session-end' | 'session-end'): boolean => {
      const preventDefault = vi.fn();
      const event: Partial<WindowSessionEndEvent> = { reasons: ['shutdown'], preventDefault };
      win.emit(name, event);
      return preventDefault.mock.calls.length > 0;
    };

    expect(emit('query-session-end')).toBe(true);
    busy = false;
    expect(emit('query-session-end')).toBe(false);
    expect(end).not.toHaveBeenCalled();

    expect(emit('session-end')).toBe(false);
    expect(end).toHaveBeenCalledOnce();
  });

  it('does not block query-session-end when busy is omitted', () => {
    const win = new EventEmitter();
    const end = vi.fn();
    guardSessionEnd(win as unknown as BrowserWindow, { end });

    const preventDefault = vi.fn();
    win.emit('query-session-end', { reasons: ['shutdown'], preventDefault });
    expect(preventDefault).not.toHaveBeenCalled();

    win.emit('session-end');
    expect(end).toHaveBeenCalledOnce();
  });
});
