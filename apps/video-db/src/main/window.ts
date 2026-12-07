import { PRODUCT_NAME } from '@shared/product';
import { BrowserWindow, nativeTheme, shell } from 'electron';
import path from 'node:path';
import windowsIcon from '../../build/icon.ico';
import linuxIcon from '../../build/icons/256x256.png';
import { handleZoom, trafficLightPosition } from './zoom';

export interface MainWindowOptions {
  readonly url: string;
  readonly preload: string;
}

/**
 * The web pages the interface links to (`target="_blank"`): a film or show on TMDb, a title on
 * IMDb, and where a key for TMDb is created. These open in the default browser; no other does.
 */
const EXTERNAL_PAGES: readonly RegExp[] = [
  /^https:\/\/www\.themoviedb\.org\/(?:movie|tv)\/\d+$/,
  /^https:\/\/www\.themoviedb\.org\/settings\/api$/,
  /^https:\/\/www\.imdb\.com\/title\/tt\d+\/$/,
];

/** Whether `url` is a page that the interface may send the default browser to. */
export function isExternalPage(url: string): boolean {
  return EXTERNAL_PAGES.some((pattern) => pattern.test(url));
}

/**
 * The renderer's `--bg` token in each scheme, so the window never flashes white on open.
 * window.spec.ts fails when the two drift apart.
 */
const BACKGROUND = { light: '#f6f6f7', dark: '#141518' } as const;

/**
 * The icon of the window and its taskbar button on Windows and Linux, drawn by `pnpm icons`. An
 * installed app has it already; run from the project, it would otherwise be Electron's. macOS
 * takes the icon of the app.
 */
const windowIcon = (): string =>
  path.join(import.meta.dirname, process.platform === 'win32' ? windowsIcon : linuxIcon);

/**
 * `scheme://host[:port]` of `url`; `null` when it is not a URL. Node's `URL.origin` is `"null"` for
 * schemes it does not know, `app:` included: comparing those would let `file:` or `data:` pages
 * pass for the app.
 */
export function originOf(url: string): string | null {
  const parsed = URL.parse(url);
  return parsed === null ? null : `${parsed.protocol}//${parsed.host.toLowerCase()}`;
}

export function createMainWindow({ url, preload }: MainWindowOptions): BrowserWindow {
  const window = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 720,
    minHeight: 480,
    show: false,
    title: PRODUCT_NAME,
    backgroundColor: nativeTheme.shouldUseDarkColors ? BACKGROUND.dark : BACKGROUND.light,
    // On macOS the toolbar doubles as the title bar.
    ...(process.platform === 'darwin'
      ? { titleBarStyle: 'hiddenInset', trafficLightPosition: trafficLightPosition(1) }
      : { autoHideMenuBar: true, icon: windowIcon() }),
    webPreferences: {
      preload,
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      spellcheck: false,
    },
  });

  window.once('ready-to-show', () => {
    window.show();
  });

  handleZoom(window);

  // The app never leaves its own pages. The web pages it links to open in the default browser.
  const origin = originOf(url);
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

  void window.loadURL(url);
  return window;
}
