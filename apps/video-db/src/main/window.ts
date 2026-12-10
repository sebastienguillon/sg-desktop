import { createMainWindow as openHardenedWindow } from '@sg/electron-kit/main';
import { PRODUCT_NAME } from '@shared/product';
import type { BrowserWindow } from 'electron';
import path from 'node:path';
import windowsIcon from '../../build/icon.ico';
import linuxIcon from '../../build/icons/256x256.png';

export interface MainWindowOptions {
  readonly url: string;
  readonly preload: string;
  readonly stateFile?: string;
  readonly show?: boolean;
  readonly recovery?: boolean;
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
 * The icon of the window and its taskbar button on Windows and Linux, drawn by `pnpm icons`. An
 * installed app has it already; run from the project, it would otherwise be Electron's. macOS
 * takes the icon of the app.
 */
const windowIcon = (): string =>
  path.join(import.meta.dirname, process.platform === 'win32' ? windowsIcon : linuxIcon);

export function createMainWindow({
  url,
  preload,
  stateFile,
  show,
  recovery,
}: MainWindowOptions): BrowserWindow {
  return openHardenedWindow({
    url,
    preload,
    title: PRODUCT_NAME,
    size: { width: 1280, height: 820, minWidth: 720, minHeight: 480 },
    isExternalPage,
    icon: windowIcon(),
    ...(stateFile === undefined ? {} : { stateFile }),
    ...(show === undefined ? {} : { show }),
    ...(recovery === undefined ? {} : { recovery }),
  });
}
