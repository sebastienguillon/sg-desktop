import { createMainWindow as openHardenedWindow } from '@sg/electron-kit/main';
import { FFMPEG_DOWNLOAD_PAGE } from '@shared/ffmpeg-version';
import { PRODUCT_NAME } from '@shared/product';
import type { BrowserWindow } from 'electron';
import { handleZoom, trafficLightPosition } from './zoom';

export interface MainWindowOptions {
  readonly url: string;
  readonly preload: string;
  readonly stateFile?: string;
}

/** The web pages the interface links to (`target="_blank"`): they open in the default browser. */
const EXTERNAL_PAGES: ReadonlySet<string> = new Set([FFMPEG_DOWNLOAD_PAGE]);

/**
 * The renderer's `--bg` token in each scheme, so the window never flashes white on open.
 * window.spec.ts fails when the two drift apart.
 */
const BACKGROUND = { light: '#f6f6f7', dark: '#141518' } as const;

export function createMainWindow({ url, preload, stateFile }: MainWindowOptions): BrowserWindow {
  return openHardenedWindow({
    url,
    preload,
    title: PRODUCT_NAME,
    size: { width: 1440, height: 900, minWidth: 720, minHeight: 480 },
    background: BACKGROUND,
    isExternalPage: (target) => EXTERNAL_PAGES.has(target),
    trafficLightPosition: trafficLightPosition(1),
    ...(stateFile === undefined ? {} : { stateFile }),
    onZoom: (window) => {
      handleZoom(window);
    },
  });
}
