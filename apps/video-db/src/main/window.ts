import { createMainWindow as openHardenedWindow } from '@sg/electron-kit/main';
import { PRODUCT_NAME } from '@shared/product';
import type { BrowserWindow } from 'electron';
import path from 'node:path';
import windowsIcon from '../../build/icon.ico';
import linuxIcon from '../../build/icons/256x256.png';
import { handleZoom, trafficLightPosition } from './zoom';

export interface MainWindowOptions {
  readonly url: string;
  readonly preload: string;
  readonly stateFile?: string;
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

export function createMainWindow({ url, preload, stateFile }: MainWindowOptions): BrowserWindow {
  return openHardenedWindow({
    url,
    preload,
    title: PRODUCT_NAME,
    size: { width: 1280, height: 820, minWidth: 720, minHeight: 480 },
    background: BACKGROUND,
    isExternalPage,
    trafficLightPosition: trafficLightPosition(1),
    icon: windowIcon(),
    ...(stateFile === undefined ? {} : { stateFile }),
    onZoom: (window) => {
      handleZoom(window);
    },
  });
}
