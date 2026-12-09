import type {
  Episode,
  FileSummary,
  LibraryRoot,
  LibraryStatus,
  ShowDetail,
  ShowSummary,
  TitleDetail,
  TitleSummary,
} from '@shared/model';
import { vi } from 'vitest';

/** What the pages use of a browser that jsdom lacks: nothing is laid out in tests. */
export function stubLayout(): void {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe(): void {
        // Nothing to measure.
      }
      disconnect(): void {
        // Nothing to stop.
      }
    },
  );
  Element.prototype.scrollTo = () => undefined;
  // jsdom shows no dialog: match Chromium's modal state checks and close event.
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement): void {
    if (this.open) {
      throw new DOMException('The dialog is already open.', 'InvalidStateError');
    }
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement): void {
    if (!this.open) {
      return;
    }
    this.removeAttribute('open');
    this.dispatchEvent(new Event('close'));
  };
}

/**
 * The text of an element as it reads, one space between its pieces. `textContent` runs together
 * the pieces that only their layout sets apart.
 */
export function textOf(element: Element | null): string {
  if (element === null) {
    return '';
  }
  const walker = element.ownerDocument.createTreeWalker(element, NodeFilter.SHOW_TEXT);
  const pieces: string[] = [];
  while (walker.nextNode() !== null) {
    const piece = (walker.currentNode.textContent ?? '').replace(/\s+/g, ' ').trim();
    if (piece !== '') {
      pieces.push(piece);
    }
  }
  return pieces.join(' ');
}

export const filmsRoot: LibraryRoot = {
  id: 1,
  path: 'D:\\Media\\Films',
  kind: 'films',
  online: true,
  fileCount: 2,
  missingCount: 0,
  lastScan: null,
};

export const status = (changes: Partial<LibraryStatus> = {}): LibraryStatus => ({
  scan: null,
  rescan: null,
  changes: { films: null, series: null },
  lastRescan: { films: null, series: null },
  fileCount: 2,
  missingCount: 0,
  titleCount: 2,
  showCount: 0,
  probeUnavailable: false,
  lookupReady: false,
  lookups: null,
  lastLookups: null,
  ...changes,
});

export const file = (
  id: number,
  name: string,
  changes: Partial<FileSummary> = {},
): FileSummary => ({
  id,
  rootId: 1,
  dir: 'Halvorsen, Nora',
  name,
  ext: 'mkv',
  size: 1_500_000_000,
  mtimeMs: new Date(2020, 0, 15).getTime(),
  state: 'present',
  duplicate: false,
  durationMs: 7_020_000,
  width: 1920,
  height: 800,
  titleId: null,
  titleKind: null,
  titleName: null,
  frame: null,
  ...changes,
});

export const film = (
  id: number,
  name: string,
  changes: Partial<TitleSummary> = {},
): TitleSummary => ({
  id,
  name,
  year: null,
  status: 'proposed',
  seen: false,
  rating: null,
  directors: '',
  durationMs: 7_020_000,
  copies: 1,
  extras: 0,
  availability: 'present',
  addedAt: new Date(2026, 10, 30).getTime(),
  match: null,
  poster: null,
  lookedUpAt: null,
  ...changes,
});

export const detail = (
  id: number,
  name: string,
  changes: Partial<TitleDetail> = {},
): TitleDetail => ({
  id,
  name,
  nameSource: 'file',
  originalName: '',
  otherNames: [],
  year: null,
  yearSource: null,
  status: 'proposed',
  seen: false,
  rating: null,
  note: '',
  credits: [],
  files: [],
  tmdbId: null,
  imdbId: null,
  runtimeMin: null,
  poster: null,
  lookedUpAt: null,
  lookupMiss: null,
  ...changes,
});

export const seriesRoot: LibraryRoot = {
  id: 2,
  path: 'D:\\Media\\Series',
  kind: 'series',
  online: true,
  fileCount: 3,
  missingCount: 0,
  lastScan: null,
};

export const showRow = (
  id: number,
  name: string,
  changes: Partial<ShowSummary> = {},
): ShowSummary => ({
  id,
  name,
  year: null,
  status: 'proposed',
  rating: null,
  episodes: 3,
  seen: 0,
  seasons: 1,
  availability: 'present',
  addedAt: new Date(2026, 11, 5).getTime(),
  match: null,
  ...changes,
});

export const episode = (
  id: number,
  season: number | null,
  number: number | null,
  name: string,
  changes: Partial<Episode> = {},
): Episode => ({
  id,
  season,
  number,
  aired: null,
  name,
  nameSource: 'file',
  status: 'proposed',
  seen: false,
  rating: null,
  note: '',
  durationMs: 1_320_000,
  availability: 'present',
  files: [],
  lookedUp: false,
  ...changes,
});

export const show = (id: number, name: string, changes: Partial<ShowDetail> = {}): ShowDetail => ({
  id,
  name,
  nameSource: 'folder',
  year: null,
  yearSource: null,
  status: 'proposed',
  rating: null,
  note: '',
  credits: [],
  episodes: [],
  extras: [],
  tmdbId: null,
  imdbId: null,
  poster: null,
  lookedUpAt: null,
  lookupMiss: null,
  ...changes,
});
