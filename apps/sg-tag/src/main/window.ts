import { createMainWindow as openHardenedWindow } from '@sg/electron-kit/main';
import { FFMPEG_DOWNLOAD_PAGE } from '@shared/ffmpeg-version';
import { PRODUCT_NAME } from '@shared/product';
import type { BrowserWindow } from 'electron';

export interface MainWindowOptions {
  readonly url: string;
  readonly preload: string;
  readonly stateFile?: string;
  readonly show?: boolean;
  readonly recovery?: boolean;
}

/** The web pages the interface links to (`target="_blank"`): they open in the default browser. */
const EXTERNAL_PAGES: ReadonlySet<string> = new Set([FFMPEG_DOWNLOAD_PAGE]);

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
    size: { width: 1440, height: 900, minWidth: 720, minHeight: 480 },
    isExternalPage: (target) => EXTERNAL_PAGES.has(target),
    ...(stateFile === undefined ? {} : { stateFile }),
    ...(show === undefined ? {} : { show }),
    ...(recovery === undefined ? {} : { recovery }),
  });
}
