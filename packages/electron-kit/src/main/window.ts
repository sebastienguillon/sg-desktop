import type { BrowserWindowConstructorOptions, Point, Rectangle } from 'electron';
import { app, BrowserWindow, dialog, nativeTheme, screen, shell } from 'electron';
import { createLogger } from '../shared/log';
import type { WindowBackground } from './chrome';
import { trafficLightPosition as defaultTrafficLightPosition, WINDOW_BACKGROUND } from './chrome';
import { originOf, trustedOriginOf } from './security';
import type { WindowSize } from './window-bounds';
import { readWindowState, resolveWindowState, trackWindowState } from './window-bounds';
import { handleZoom } from './zoom';

const log = createLogger('window');

/** Chromium's `ERR_ABORTED`: normal when a navigation is canceled or replaced. */
const ERR_ABORTED = -3;
/** Two renderer crashes within this window trigger a prompt instead of auto-reloading. */
const CRASH_LOOP_WINDOW_MS = 30_000;

export interface MainWindowOptions {
  /** Initial URL to load (`app://bundle/` in production, or the dev server URL). */
  readonly url: string;
  /** Absolute path to the compiled CommonJS preload script. */
  readonly preload: string;
  /** Window title (also used in load-failure, crash and unresponsive dialogs). */
  readonly title: string;
  /** Default and minimum window dimensions. */
  readonly size: WindowSize;
  /** Light and dark background hex colors matching the renderer's `--bg` token; defaults to `WINDOW_BACKGROUND`. */
  readonly background?: WindowBackground;
  /**
   * Whether a `target="_blank"` / `window.open` URL may open in the system browser. Every
   * `window.open` inside Electron is still denied.
   */
  readonly isExternalPage: (url: string) => boolean;
  /** macOS traffic-light coordinates for `titleBarStyle: 'hiddenInset'`; defaults to `trafficLightPosition(1)`. */
  readonly trafficLightPosition?: Point;
  /** Optional window icon path for Windows and Linux (macOS uses the app bundle icon). */
  readonly icon?: string;
  /**
   * Optional JSON file path (e.g. `<userData>/window-state.json`) where bounds and maximized state
   * are persisted across launches and clamped to the display work area.
   */
  readonly stateFile?: string;
  /** Called when the user picks Quit from a recovery dialog; defaults to `app.quit()`. */
  readonly onQuit?: () => void;
  /** Whether to show and maximize the window on `ready-to-show`; defaults to `true`. */
  readonly show?: boolean;
  /** Whether to attach modal load-failure, crash, and unresponsive recovery dialogs; defaults to `true`. */
  readonly recovery?: boolean;
  /** Platform override for chrome selection (defaults to `process.platform`). */
  readonly platform?: NodeJS.Platform;
}

/**
 * Opens a hardened main `BrowserWindow`: sandboxed, context-isolated, navigation locked to its
 * own origin, `window.open` denied with an allowlisted browser hand-off, persisted bounds clamped
 * to the display work area, and recovery prompts for load failures, renderer crashes and hangs.
 */
export function createMainWindow({
  url,
  preload,
  title,
  size,
  background = WINDOW_BACKGROUND,
  isExternalPage,
  trafficLightPosition = defaultTrafficLightPosition(1),
  icon,
  stateFile,
  onQuit,
  show = true,
  recovery = true,
  platform = process.platform,
}: MainWindowOptions): BrowserWindow {
  const origin = trustedOriginOf(url);
  const saved = stateFile === undefined ? null : readWindowState(stateFile);
  const { displays, primary } = currentWorkAreas();
  const geometry = resolveWindowState(saved, size, displays, primary);

  const chrome: Partial<BrowserWindowConstructorOptions> =
    platform === 'darwin'
      ? { titleBarStyle: 'hiddenInset', trafficLightPosition }
      : { autoHideMenuBar: true, ...(icon === undefined ? {} : { icon }) };

  const window = new BrowserWindow({
    width: geometry.width,
    height: geometry.height,
    ...(geometry.x !== undefined && geometry.y !== undefined
      ? { x: geometry.x, y: geometry.y }
      : {}),
    minWidth: size.minWidth,
    minHeight: size.minHeight,
    show: false,
    title,
    backgroundColor: nativeTheme.shouldUseDarkColors ? background.dark : background.light,
    ...chrome,
    webPreferences: {
      preload,
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      spellcheck: false,
    },
  });

  if (show) {
    window.once('ready-to-show', () => {
      if (geometry.maximized) {
        window.maximize();
      }
      if (!window.isVisible()) {
        window.show();
      }
    });
  }

  if (stateFile !== undefined) {
    trackWindowState(window, stateFile, { initial: saved });
  }

  // The app never leaves its own pages: this also keeps a file dropped outside a drop zone from
  // replacing the app. Only allowlisted external pages open in the system browser.
  window.webContents.setWindowOpenHandler(({ url: target }) => {
    if (isExternalPage(target)) {
      void shell.openExternal(target);
    }
    return { action: 'deny' };
  });
  window.webContents.on('will-navigate', (event, target) => {
    if (originOf(target) !== origin) {
      event.preventDefault();
    }
  });
  window.webContents.on('will-redirect', (event, target) => {
    if (originOf(target) !== origin) {
      event.preventDefault();
    }
  });

  handleZoom(window, platform);

  const load = (): void => {
    if (window.isDestroyed()) {
      return;
    }
    void window.loadURL(url).catch((error: unknown) => {
      // `did-fail-load` handles user-facing recovery; keep the promise from rejecting unhandled.
      log.warn(`loadURL rejected for ${url}:`, error);
    });
  };

  if (recovery) {
    attachWindowRecovery(window, {
      title,
      reload: load,
      quit:
        onQuit ??
        (() => {
          app.quit();
        }),
    });
  }

  load();
  return window;
}

export interface SessionEndHooks {
  /** Whether ending the session now would lose work; when omitted, never blocks shutdown. */
  readonly busy?: () => boolean;
  /** Synchronous: the app exits as soon as it returns. */
  readonly end: () => void;
}

/**
 * Windows only. A shutdown, a restart or a log-off skips `before-quit` and `will-quit`, and the app
 * exits as soon as `session-end` returns. While `busy` is true, Windows is asked to wait: it lists
 * the app among those keeping the session from ending, where the user can cancel. If it ends
 * anyway, `end` is the last chance to clean up.
 */
export function guardSessionEnd(window: BrowserWindow, { busy, end }: SessionEndHooks): void {
  if (busy !== undefined) {
    window.on('query-session-end', (event) => {
      if (busy()) {
        event.preventDefault();
      }
    });
  }
  window.on('session-end', () => {
    end();
  });
}

interface RecoveryHooks {
  readonly title: string;
  readonly reload: () => void;
  readonly quit: () => void;
}

function attachWindowRecovery(window: BrowserWindow, { title, reload, quit }: RecoveryHooks): void {
  let recovering = false;
  let lastCrashAt: number | null = null;
  let unresponsive = false;

  const prompt = (
    options: Electron.MessageBoxOptions,
    onResponse: (response: number) => void,
  ): void => {
    if (recovering || window.isDestroyed()) {
      return;
    }
    recovering = true;
    // A load failure or early crash while `show: false` would otherwise keep the app alive and hidden.
    if (!window.isVisible()) {
      window.show();
    }
    void dialog
      .showMessageBox(window, options)
      .then(({ response }) => {
        if (!window.isDestroyed()) {
          onResponse(response);
        }
      })
      .catch((error: unknown) => {
        log.error('Cannot show recovery dialog:', error);
      })
      .finally(() => {
        recovering = false;
      });
  };

  window.webContents.on(
    'did-fail-load',
    (_event, errorCode, errorDescription, validatedURL, isMainFrame) => {
      if (!isMainFrame || errorCode === ERR_ABORTED) {
        return;
      }
      log.error(
        `Cannot load ${validatedURL === '' ? title : validatedURL}: ${errorDescription} (${errorCode})`,
      );
      prompt(
        {
          type: 'error',
          message: `Cannot load ${title}.`,
          detail: `The window failed to load (${errorDescription}). Reload to try again, or quit.`,
          buttons: ['Reload', 'Quit'],
          defaultId: 0,
          cancelId: 1,
          noLink: true,
        },
        (response) => {
          if (response === 0) {
            reload();
          } else {
            quit();
          }
        },
      );
    },
  );

  window.webContents.on('render-process-gone', (_event, details) => {
    if (details.reason === 'clean-exit') {
      return;
    }
    log.error(`Renderer process gone: ${details.reason} (exit code ${details.exitCode})`);
    if (window.isDestroyed()) {
      return;
    }
    const now = Date.now();
    const unrecoverable =
      details.reason === 'launch-failed' || details.reason === 'integrity-failure';
    const repeated = lastCrashAt !== null && now - lastCrashAt < CRASH_LOOP_WINDOW_MS;
    lastCrashAt = now;
    if (!unrecoverable && !repeated) {
      reload();
      return;
    }
    prompt(
      {
        type: 'error',
        message: `Cannot keep ${title} running.`,
        detail: `The window stopped unexpectedly (${details.reason}). Reload to try again, or quit.`,
        buttons: ['Reload', 'Quit'],
        defaultId: 0,
        cancelId: 1,
        noLink: true,
      },
      (response) => {
        if (response === 0) {
          lastCrashAt = null;
          reload();
        } else {
          quit();
        }
      },
    );
  });

  window.on('unresponsive', () => {
    unresponsive = true;
    log.warn(`${title} is not responding.`);
    prompt(
      {
        type: 'warning',
        message: `${title} is not responding.`,
        detail: 'Wait for the window to respond, reload it, or quit.',
        buttons: ['Wait', 'Reload', 'Quit'],
        defaultId: 0,
        cancelId: 0,
        noLink: true,
      },
      (response) => {
        if (response === 1) {
          unresponsive = false;
          reload();
        } else if (response === 2) {
          quit();
        }
      },
    );
  });

  window.on('responsive', () => {
    if (unresponsive) {
      unresponsive = false;
      log.info(`${title} is responding again.`);
    }
  });
}

const EMPTY_AREA: Rectangle = { x: 0, y: 0, width: 0, height: 0 };

function currentWorkAreas(): { readonly displays: Rectangle[]; readonly primary: Rectangle } {
  if (
    typeof screen.getAllDisplays !== 'function' ||
    typeof screen.getPrimaryDisplay !== 'function'
  ) {
    return { displays: [], primary: EMPTY_AREA };
  }
  const displays = screen.getAllDisplays().map((display) => display.workArea);
  const primary = screen.getPrimaryDisplay().workArea;
  return { displays, primary };
}
