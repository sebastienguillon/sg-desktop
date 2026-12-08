import { createMainWindow as openHardenedWindow, originOf } from '@sg/electron-kit/main';
import { FFMPEG_DOWNLOAD_PAGE } from '@shared/ffmpeg-version';
import { PRODUCT_NAME } from '@shared/product';
import { YT_DLP_PAGE } from '@shared/yt-dlp-version';
import type { BrowserWindow, MessageBoxOptions } from 'electron';
import { handleZoom } from './zoom';

export interface MainWindowOptions {
  readonly url: string;
  readonly preload: string;
  readonly stateFile?: string;
}

/** The web pages the interface links to (`target="_blank"`): they open in the default browser. */
const EXTERNAL_PAGES: ReadonlySet<string> = new Set([YT_DLP_PAGE, FFMPEG_DOWNLOAD_PAGE]);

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
    size: { width: 1180, height: 760, minWidth: 800, minHeight: 540 },
    background: BACKGROUND,
    isExternalPage: (target) => EXTERNAL_PAGES.has(target),
    trafficLightPosition: { x: 16, y: 18 },
    ...(stateFile === undefined ? {} : { stateFile }),
    onZoom: (window, origin) => {
      handleZoom(window.webContents, {
        platform: process.platform,
        isTrusted: (frameUrl) => originOf(frameUrl) === origin,
      });
    },
  });
}

/** What would stop if the app quit now. */
export interface Work {
  /** Videos are queued or being processed. */
  readonly processing: boolean;
  /** Downloads are queued or running. */
  readonly downloading: boolean;
}

/** The question asked before quitting stops `work`, at least one part of which is going on. */
export function stopQuestion({ processing, downloading }: Work): MessageBoxOptions {
  /** `keep`: the button that cancels, which is the default. */
  const question = (message: string, detail: string, keep: string): MessageBoxOptions => ({
    type: 'warning',
    message,
    detail,
    buttons: [keep, 'Quit'],
    defaultId: 0,
    cancelId: 0,
    noLink: true,
  });
  if (!downloading) {
    return question(
      'Videos are still being processed.',
      'Quit and stop them? Unfinished videos are deleted; originals are not touched.',
      'Keep processing',
    );
  }
  if (!processing) {
    return question(
      'Videos are still being downloaded.',
      'Quit and stop them? Unfinished downloads are deleted; files already saved are kept.',
      'Keep downloading',
    );
  }
  return question(
    'Videos are still being processed and downloaded.',
    'Quit and stop them? Unfinished videos and downloads are deleted; originals are not touched.',
    'Keep going',
  );
}
