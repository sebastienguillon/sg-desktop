import type { ComponentFixture } from '@angular/core/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import type { IndexStatus } from '@shared/model';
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
    vi.stubGlobal(
      'ResizeObserver',
      class {
        private readonly callback: ResizeObserverCallback;
        constructor(callback: ResizeObserverCallback) {
          this.callback = callback;
        }
        observe(): void {
          resizeBody = (width) => {
            this.callback(
              [{ contentRect: { width } } as ResizeObserverEntry],
              this as unknown as ResizeObserver,
            );
          };
          resizeBody(1200);
        }
        disconnect(): void {
          // Nothing to stop.
        }
      },
    );
    const worker = new FakeWorkerClient();
    // A library without folders: nothing else to wait for.
    worker.respond('search', () => ({ ids: new Int32Array(0), elapsedMs: 0 }));
    worker.respond('listRoots', () => []);
    worker.respond('listTags', () => []);
    worker.respond('getStatus', () => status);
    worker.respond('getLastTagExport', () => null);
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        { provide: WorkerClient, useValue: worker },
        { provide: DESKTOP, useValue: fakeDesktop },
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
    expect(link?.querySelector('use')?.getAttribute('href')).toBe('#icon-tag');
    expect(link?.nextElementSibling?.getAttribute('aria-label')).toBe('Settings');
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
});
