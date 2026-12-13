import type { ComponentFixture } from '@angular/core/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import type { DesktopBridge } from '@shared/desktop-api';
import type {
  DeletePreview,
  FileDetails,
  FileSummary,
  IndexStatus,
  TrashFilesResult,
} from '@shared/model';
import { DESKTOP } from '../core/desktop';
import { LibraryStore } from '../core/library-store';
import { PreferencesStore } from '../core/preferences-store';
import { WorkerClient } from '../core/worker-client';
import { FakeWorkerClient, fakeDesktop, settle } from '../testing/fake-worker-client';
import { BrowserPage } from './browser-page';

const status: IndexStatus = {
  totalFiles: 0,
  scanning: null,
  pendingThumbnails: 0,
  offlineRoots: 0,
  duplicateCheck: null,
  tagTransfer: null,
  removingFolders: 0,
};

describe('BrowserPage', () => {
  let fixture: ComponentFixture<BrowserPage>;
  let host: HTMLElement;
  let worker: FakeWorkerClient;
  let desktop: DesktopBridge;
  let trashFilesSpy: ReturnType<typeof vi.fn<DesktopBridge['trashFiles']>>;
  let contextMenuSpy: ReturnType<typeof vi.fn<DesktopBridge['showFileContextMenu']>>;
  let openFileSpy: ReturnType<typeof vi.fn<DesktopBridge['openFile']>>;
  let revealFileSpy: ReturnType<typeof vi.fn<DesktopBridge['revealFile']>>;
  /** jsdom lays nothing out: gives the body observed the width a window would. */
  let resizeBody: (width: number) => void;

  const render = async (): Promise<void> => {
    await settle();
    await fixture.whenStable();
  };
  const press = async (init: KeyboardEventInit): Promise<KeyboardEvent> => {
    const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init });
    document.body.dispatchEvent(event);
    await render();
    return event;
  };

  beforeEach(async () => {
    Object.defineProperty(Element.prototype, 'scrollTo', {
      configurable: true,
      value(this: Element, to: ScrollToOptions) {
        this.scrollTop = to.top ?? this.scrollTop;
      },
    });
    vi.stubGlobal(
      'ResizeObserver',
      class {
        private readonly callback: ResizeObserverCallback;
        constructor(callback: ResizeObserverCallback) {
          this.callback = callback;
        }
        observe(target: Element): void {
          Object.defineProperty(target, 'clientWidth', { configurable: true, value: 800 });
          Object.defineProperty(target, 'clientHeight', { configurable: true, value: 600 });
          if (target.classList.contains('body')) {
            resizeBody = (width) => {
              this.callback(
                [{ contentRect: { width } } as ResizeObserverEntry],
                this as unknown as ResizeObserver,
              );
            };
            resizeBody(1200);
          } else {
            this.callback([], this as unknown as ResizeObserver);
          }
        }
        disconnect(): void {
          // Nothing to stop.
        }
      },
    );
    worker = new FakeWorkerClient();
    // A library without folders: nothing else to wait for.
    worker.respond('search', () => ({ ids: new Int32Array(0), elapsedMs: 0 }));
    worker.respond('listRoots', () => []);
    worker.respond('listTags', () => []);
    worker.respond('getStatus', () => status);
    worker.respond('getLastTagExport', () => null);
    trashFilesSpy = vi.fn<DesktopBridge['trashFiles']>((): Promise<TrashFilesResult> =>
      Promise.resolve({ trashed: [], forgotten: [], skippedOffline: 0, failed: [] }),
    );
    contextMenuSpy = vi.fn<DesktopBridge['showFileContextMenu']>(() => Promise.resolve(null));
    openFileSpy = vi.fn<DesktopBridge['openFile']>(() => Promise.resolve());
    revealFileSpy = vi.fn<DesktopBridge['revealFile']>(() => Promise.resolve());
    desktop = {
      ...fakeDesktop,
      openFile: (id) => openFileSpy(id),
      revealFile: (id) => revealFileSpy(id),
      trashFiles: (ids) => trashFilesSpy(ids),
      showFileContextMenu: (request) => contextMenuSpy(request),
    };
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        { provide: WorkerClient, useValue: worker },
        { provide: DESKTOP, useValue: desktop },
      ],
    });
    fixture = TestBed.createComponent(BrowserPage);
    host = fixture.nativeElement as HTMLElement;
    await render();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const sidebar = (): HTMLElement => host.querySelector('aside.sidebar') as HTMLElement;
  const splitter = (): HTMLElement => host.querySelector('kit-splitter') as HTMLElement;
  const pressOnSplitter = async (key: string): Promise<void> => {
    splitter().dispatchEvent(
      new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }),
    );
    await render();
  };

  it('shows the details panel at the width kept, with a handle before it', async () => {
    TestBed.inject(PreferencesStore).sidebarWidth.set(420);
    await render();
    expect(sidebar().style.width).toBe('420px');
    expect(splitter().nextElementSibling).toBe(sidebar());
    expect(splitter().getAttribute('aria-label')).toBe('Resize the details panel');
    expect(splitter().getAttribute('aria-controls')).toBe('details-sidebar');
    expect(splitter().getAttribute('aria-valuenow')).toBe('420');
  });

  it('reserves the details panel scrollbar gutter so vertical overflow does not shift its layout', () => {
    const style = getComputedStyle(sidebar());
    expect(style.overflowY).toBe('auto');
    expect(style.scrollbarGutter).toBe('stable');
  });

  it('resizes the details panel from its handle, and keeps the width', async () => {
    await pressOnSplitter('ArrowLeft');
    expect(sidebar().style.width).toBe('316px');
    expect(TestBed.inject(PreferencesStore).sidebarWidth()).toBe(316);
    await pressOnSplitter('Home');
    expect(sidebar().style.width).toBe('240px');
  });

  it('leaves the grid its share of a narrow window', async () => {
    TestBed.inject(PreferencesStore).sidebarWidth.set(600);
    resizeBody(800);
    await render();
    expect(sidebar().style.width).toBe('480px');
    expect(splitter().getAttribute('aria-valuemax')).toBe('480');
    await pressOnSplitter('End');
    expect(sidebar().style.width).toBe('480px');
  });

  it('links to the tags page from the toolbar, next to Settings', () => {
    const link = host.querySelector<HTMLAnchorElement>('.toolbar a[aria-label="Tags"]');
    expect(link?.getAttribute('href')).toBe('/tags');
    expect(link?.title).toBe('Tags');
    expect(link?.querySelector('use')?.getAttribute('href')).toBe('#icon-tags');
    expect(link?.nextElementSibling?.getAttribute('aria-label')).toBe('Settings');
  });

  it('lists only untagged files with the crossed-out tag of the toolbar, filling it while active', async () => {
    const store = TestBed.inject(LibraryStore);
    const untagged = host.querySelector<HTMLButtonElement>('[aria-label="Untagged files only"]');
    store.query.set('beach');
    await render();
    expect(untagged?.getAttribute('aria-pressed')).toBe('false');
    expect(untagged?.querySelector('use')?.getAttribute('href')).toBe('#icon-tag-off');

    untagged?.click();
    await render();
    expect(store.query()).toBe('beach is:untagged');
    expect(untagged?.getAttribute('aria-pressed')).toBe('true');
    expect(untagged?.querySelector('use')?.getAttribute('href')).toBe('#icon-tag-off-filled');

    untagged?.click();
    await render();
    expect(store.query()).toBe('beach');
    expect(untagged?.getAttribute('aria-pressed')).toBe('false');
    expect(untagged?.querySelector('use')?.getAttribute('href')).toBe('#icon-tag-off');
  });

  it('lists only favorites with the star of the toolbar, keeping the rest of the search', async () => {
    const store = TestBed.inject(LibraryStore);
    const star = host.querySelector<HTMLButtonElement>('[aria-label="Favorites only"]');
    store.query.set('beach');
    await render();
    expect(star?.getAttribute('aria-pressed')).toBe('false');

    star?.click();
    await render();
    expect(store.query()).toBe('beach is:favorite');
    expect(star?.getAttribute('aria-pressed')).toBe('true');
    star?.click();
    await render();
    expect(store.query()).toBe('beach');
  });

  it('focuses the search field on ⌘-F, and leaves ⌘-comma to the app', async () => {
    const search = host.querySelector<HTMLInputElement>('input[aria-label="Search files"]');
    await press({ key: 'f', metaKey: true });
    expect(document.activeElement).toBe(search);

    const settings = await press({ key: ',', metaKey: true });
    expect(settings.defaultPrevented).toBe(false);
  });

  it('opens the delete confirmation dialog on Delete, cancels cleanly, confirms deletion, and handles context menu actions', async () => {
    const summary = (id: number): FileSummary => ({
      id,
      name: `photo-${id}.jpg`,
      kind: 'image',
      format: 'JPG',
      size: 1_000,
      mtimeMs: 1,
      width: null,
      height: null,
      durationMs: null,
      offline: false,
      favorite: false,
    });
    const details = (id: number): FileDetails => ({
      ...summary(id),
      path: `/library/photo-${id}.jpg`,
      folder: '',
      rootPath: '/library',
      birthtimeMs: null,
      codec: null,
      missing: false,
      tags: [],
      copies: [],
    });
    let currentIds = [10, 11];
    worker.respond('search', () => ({ ids: Int32Array.from(currentIds), elapsedMs: 1 }));
    worker.respond('getFiles', (ids) => ids.map((id) => summary(id)));
    worker.respond('getDetails', (id) => details(id));
    worker.respond('getSelectionTags', () => []);
    worker.respond('getCatalogEntry', () => null);
    worker.respond('getCatalogMatches', () => []);
    worker.respond('toggleFavorite', () => true);
    worker.respond('previewDelete', (ids): DeletePreview => ({
      total: ids.length,
      trashable: ids.length,
      missing: 0,
      offline: 0,
      withMetadata: 0,
      singleName: ids.length === 1 ? `photo-${ids[0]!}.jpg` : null,
      singleMissing: false,
      busy: false,
    }));
    worker.respond('fileContextMenu', (ids) => ({
      count: ids.length,
      canOpen: ids.length === 1,
      canReveal: ids.length === 1,
      allFavorites: false,
      canDelete: true,
      missingOnly: false,
    }));
    worker.emit('filesChanged', { ids: null });
    await render();
    await render();

    const grid = host.querySelector<HTMLElement>('app-file-grid [role="listbox"]')!;
    const tile0 = host.querySelector<HTMLElement>('app-file-tile[data-index="0"]')!;
    tile0.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    await render();

    // Pressing Delete opens the confirmation dialog with Cancel focused first.
    grid.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Delete', bubbles: true, cancelable: true }),
    );
    await render();
    expect(host.querySelector('app-delete-dialog .title')?.textContent).toBe(
      'Move “photo-10.jpg” to Trash?',
    );
    const cancel = [...host.querySelectorAll<HTMLButtonElement>('app-delete-dialog button')].find(
      (btn) => btn.textContent.trim() === 'Cancel',
    );
    expect(document.activeElement).toBe(cancel);
    cancel?.click();
    await render();
    expect(host.querySelector('app-delete-dialog')).toBeNull();
    expect(trashFilesSpy).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(grid);

    // Right-clicking triggers the native menu and dispatches the chosen action (`delete`).
    contextMenuSpy.mockResolvedValueOnce('reveal');
    tile0.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
    await render();
    expect(revealFileSpy).toHaveBeenCalledWith(10);

    contextMenuSpy.mockResolvedValueOnce('delete');
    tile0.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
    await render();
    expect(host.querySelector('app-delete-dialog')).not.toBeNull();

    // Confirming calls trashFiles and closes the dialog on success.
    trashFilesSpy.mockResolvedValueOnce({
      trashed: [10],
      forgotten: [],
      skippedOffline: 0,
      failed: [],
    });
    const confirmBtn = [
      ...host.querySelectorAll<HTMLButtonElement>('app-delete-dialog button'),
    ].find((btn) => btn.textContent.trim() === 'Move to Trash');
    confirmBtn?.click();
    await render();
    expect(trashFilesSpy).toHaveBeenCalledWith([10]);
    expect(host.querySelector('app-delete-dialog')).toBeNull();

    // Deleting the remaining tile never leaves focus on <body> when the grid unmounts.
    currentIds = [];
    worker.emit('filesChanged', { ids: [10, 11] });
    await render();
    const search = host.querySelector<HTMLInputElement>('input[aria-label="Search files"]');
    expect(document.activeElement).toBe(search);
  });
});
