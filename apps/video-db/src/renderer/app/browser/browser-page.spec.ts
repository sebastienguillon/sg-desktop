import type { ComponentFixture } from '@angular/core/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import type { DesktopBridge } from '@shared/desktop-api';
import type { FileSummary, LibraryRoot } from '@shared/model';
import { DEFAULT_SETTINGS } from '@shared/model';
import { DESKTOP } from '../core/desktop';
import { FilmsStore } from '../core/films-store';
import { LibraryStore } from '../core/library-store';
import { SeriesStore } from '../core/series-store';
import { WorkerClient } from '../core/worker-client';
import { FakeWorkerClient, fakeDesktop, settle } from '../testing/fake-worker-client';
import { file, film, filmsRoot, showRow, status, stubLayout, textOf } from '../testing/fixtures';
import { BrowserPage } from './browser-page';

describe('BrowserPage', () => {
  let fixture: ComponentFixture<BrowserPage>;
  let host: HTMLElement;
  let worker: FakeWorkerClient;
  let roots: LibraryRoot[];
  let files: FileSummary[];
  let desktop: { -readonly [K in keyof DesktopBridge]: DesktopBridge[K] };

  /** Twice: what the page asks the worker when it is first drawn is drawn in turn. */
  const render = async (): Promise<void> => {
    for (let round = 0; round < 2; round++) {
      await settle();
      await fixture.whenStable();
    }
  };
  const mount = async (): Promise<void> => {
    fixture = TestBed.createComponent(BrowserPage);
    host = fixture.nativeElement as HTMLElement;
    await render();
  };
  const text = (selector: string): string => textOf(host.querySelector(selector));
  const button = (label: string): HTMLButtonElement => {
    const found = [...host.querySelectorAll('button')].find(
      (candidate) => candidate.textContent.trim() === label,
    );
    if (found === undefined) {
      throw new Error(`No button "${label}"`);
    }
    return found;
  };
  const type = async (query: string): Promise<void> => {
    const input = host.querySelector<HTMLInputElement>('input[type=search]');
    if (input === null) {
      throw new Error('No search field');
    }
    input.value = query;
    input.dispatchEvent(new Event('input'));
    await render();
  };
  /** Loads the rows and puts the keyboard on row `index`. */
  const focus = async (index: number): Promise<void> => {
    const { list } = TestBed.inject(LibraryStore);
    list.ensureLoaded(files.map((each) => each.id));
    list.focus(index);
    await render();
  };

  beforeAll(() => {
    stubLayout();
  });

  afterAll(() => {
    vi.unstubAllGlobals();
  });

  beforeEach(() => {
    roots = [filmsRoot];
    files = [file(1, 'Iron Tide (1984).mkv'), file(2, 'Glass City (1986).mkv')];
    worker = new FakeWorkerClient();
    worker.respond('listRoots', () => roots);
    worker.respond('getStatus', () => status({ fileCount: files.length }));
    worker.respond('getSettings', () => DEFAULT_SETTINGS);
    worker.respond('search', ({ query }) => ({
      ids: Int32Array.from(
        files.filter((each) => each.name.toLowerCase().includes(query)).map((each) => each.id),
      ),
      elapsedMs: 1,
    }));
    worker.respond('getFiles', (ids) => files.filter((each) => ids.includes(each.id)));
    worker.respond('searchTitles', () => ({ ids: new Int32Array(0), elapsedMs: 1 }));
    worker.respond('getTitles', () => []);
    desktop = { ...fakeDesktop };
    TestBed.configureTestingModule({
      providers: [
        provideRouter([{ path: '**', component: BrowserPage }]),
        { provide: WorkerClient, useValue: worker },
        { provide: DESKTOP, useValue: desktop },
      ],
    });
  });

  it('points to the Folders page while no folder is listed, and says that nothing is read unasked', async () => {
    roots = [];
    files = [];
    await mount();

    expect(text('.empty h2')).toBe('No folder is listed yet');
    expect(text('.empty p')).toBe(
      'Only the folders you list are ever read, and only when you ask for a scan.',
    );
    expect(host.querySelector('.empty a')?.getAttribute('href')).toBe('/folders');
  });

  it('points to the Folders page while no file is listed', async () => {
    files = [];
    await mount();

    expect(text('.empty h2')).toBe('No files listed yet');
    expect(host.querySelector('.empty a')?.getAttribute('href')).toBe('/folders');
  });

  it('searches as the query is typed, and says when nothing matches', async () => {
    await mount();
    expect(host.querySelector('app-file-list')).not.toBeNull();

    await type('glass');
    expect(Array.from(TestBed.inject(LibraryStore).ids())).toEqual([2]);

    await type('zzz');
    expect(text('.empty h2')).toBe('No files match “zzz”');
  });

  it('shows where the focused file is, and opens or reveals it', async () => {
    const opened: number[] = [];
    const revealed: number[] = [];
    desktop.openFile = (id) => {
      opened.push(id);
      return Promise.resolve();
    };
    desktop.revealFile = (id) => {
      revealed.push(id);
      return Promise.resolve();
    };
    await mount();
    await focus(1);

    expect(text('.selection .path')).toBe(
      'D:\\Media\\Films\\Halvorsen, Nora\\Glass City (1986).mkv',
    );

    button('Open').click();
    button('Show in folder').click();
    await render();

    expect(opened).toEqual([2]);
    expect(revealed).toEqual([2]);
  });

  it('does not offer to open a file that is missing, and says why opening failed', async () => {
    files = [
      file(1, 'Iron Tide (1984).mkv', { state: 'missing' }),
      file(2, 'Cold Harbor (1996).mkv'),
    ];
    desktop.openFile = () =>
      Promise.reject(
        new Error("Error invoking remote method 'shell:open-file': Error: No player for it."),
      );
    await mount();
    await focus(0);

    expect(button('Open').disabled).toBe(true);
    expect(button('Show in folder').disabled).toBe(true);

    await focus(1);
    button('Open').click();
    await render();

    expect(text('app-status-bar .warning')).toBe('No player for it.');
  });

  it('names the film of each file, and shows the film of the focused one when asked', async () => {
    files = [file(1, 'Iron Tide (1984).mkv', { titleId: 7, titleName: 'Iron Tide' })];
    worker.respond('searchTitles', () => ({ ids: Int32Array.of(3, 7), elapsedMs: 1 }));
    worker.respond('getTitles', () => [film(3, 'Cold Harbor'), film(7, 'Iron Tide')]);
    await mount();
    await focus(0);

    expect(text('app-file-list .row .film')).toBe('Iron Tide');

    button('Iron Tide').click();
    await render();

    expect(TestBed.inject(Router).url).toBe('/');
    expect(TestBed.inject(FilmsStore).focusedId()).toBe(7);
  });

  it('names the show and episode of a file of a series, and shows the show when asked', async () => {
    files = [
      file(1, 'Harbor Street S01E02.avi', {
        titleId: 4,
        titleKind: 'show',
        titleName: 'Harbor Street · S01E02 The Nightwatch',
      }),
    ];
    worker.respond('searchShows', () => ({ ids: Int32Array.of(4), elapsedMs: 1 }));
    worker.respond('getShows', () => [showRow(4, 'Harbor Street')]);
    await mount();
    await focus(0);

    expect(text('app-file-list .row .film')).toBe('Harbor Street · S01E02 The Nightwatch');

    button('Harbor Street · S01E02 The Nightwatch').click();
    await render();

    expect(TestBed.inject(Router).url).toBe('/series');
    expect(TestBed.inject(SeriesStore).focusedId()).toBe(4);
  });

  it('makes a film of a file that has none, or gives the file to a film', async () => {
    worker.respond('moveFile', () => 9);
    worker.respond('searchTitles', () => ({ ids: Int32Array.of(3), elapsedMs: 1 }));
    worker.respond('getTitles', () => [film(3, 'Glass City', { year: 1986 })]);
    await mount();
    await focus(1);

    button('New film').click();
    await render();
    expect(worker.callsTo('moveFile')).toEqual([[2, null, null]]);

    button('Add to a film…').click();
    await render();
    expect(text('dialog h2')).toBe('Which film is “Glass City (1986).mkv” a file of?');
    host.querySelector<HTMLButtonElement>('dialog .film')?.click();
    await render();

    expect(worker.callsTo('moveFile')).toEqual([
      [2, null, null],
      [2, null, 3],
    ]);
  });

  it('counts the files listed, of those the catalogue holds, and the missing ones', async () => {
    worker.respond('getStatus', () => status({ fileCount: 2, missingCount: 1 }));
    await mount();
    expect(text('app-status-bar')).toBe('2 files 1 missing');

    await type('iron');
    expect(text('app-status-bar')).toBe('1 of 2 files 1 missing');
  });

  it('puts the keyboard in the search field on Ctrl-F and on a slash', async () => {
    desktop.platform = 'win32';
    await mount();
    const input = host.querySelector('input[type=search]');

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'f', ctrlKey: true }));
    expect(document.activeElement).toBe(input);

    (document.activeElement as HTMLElement).blur();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: '/' }));
    expect(document.activeElement).toBe(input);
  });
});
