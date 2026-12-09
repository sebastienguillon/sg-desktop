import type { ComponentFixture } from '@angular/core/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import type { DesktopBridge } from '@shared/desktop-api';
import type {
  FolderChanges,
  LibraryRoot,
  LookupReport,
  RescanReport,
  TitleDetail,
  TitleSummary,
} from '@shared/model';
import { DEFAULT_SETTINGS, NO_COUNTS } from '@shared/model';
import { DESKTOP } from '../core/desktop';
import { FilmsStore } from '../core/films-store';
import { PreferencesStore } from '../core/preferences-store';
import { WorkerClient } from '../core/worker-client';
import { FakeWorkerClient, fakeDesktop, settle } from '../testing/fake-worker-client';
import { detail, file, film, filmsRoot, status, stubLayout, textOf } from '../testing/fixtures';
import { FilmsPage } from './films-page';

const rescanReport = (changes: Partial<RescanReport> = {}): RescanReport => ({
  kind: 'films',
  startedAt: new Date(2026, 11, 5, 9, 0).getTime(),
  finishedAt: new Date(2026, 11, 5, 9, 2).getTime(),
  outcome: 'done',
  counts: NO_COUNTS,
  held: [],
  unreachable: [],
  newTitles: 0,
  ...changes,
});

const lookupReport = (changes: Partial<LookupReport> = {}): LookupReport => ({
  subject: 'film',
  startedAt: new Date(2026, 11, 5, 10, 0).getTime(),
  finishedAt: new Date(2026, 11, 5, 10, 5).getTime(),
  outcome: 'done',
  done: 2,
  total: 2,
  matched: 1,
  missed: 1,
  failed: 0,
  error: null,
  ...changes,
});

const folderChanges = (changes: Partial<FolderChanges> = {}): FolderChanges => ({
  kind: 'films',
  checkedAt: new Date(2026, 11, 5, 8, 59).getTime(),
  added: 0,
  changed: 0,
  moved: 0,
  gone: 0,
  returned: 0,
  unreachable: 0,
  unscanned: 0,
  ...changes,
});

describe('FilmsPage', () => {
  let fixture: ComponentFixture<FilmsPage>;
  let host: HTMLElement;
  let worker: FakeWorkerClient;
  let roots: LibraryRoot[];
  let films: TitleSummary[];
  let details: TitleDetail[];
  let desktop: { -readonly [K in keyof DesktopBridge]: DesktopBridge[K] };

  /** Twice: what the page asks the worker when it is first drawn is drawn in turn. */
  const render = async (): Promise<void> => {
    for (let round = 0; round < 2; round++) {
      await settle();
      await fixture.whenStable();
    }
  };
  const mount = async (): Promise<void> => {
    fixture = TestBed.createComponent(FilmsPage);
    host = fixture.nativeElement as HTMLElement;
    await render();
  };
  const text = (selector: string): string => textOf(host.querySelector(selector));
  const button = (label: string): HTMLButtonElement => {
    const found = [...host.querySelectorAll('button')].find(
      (candidate) =>
        candidate.textContent.trim() === label || candidate.getAttribute('aria-label') === label,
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
    const { list } = TestBed.inject(FilmsStore);
    list.ensureLoaded(films.map((each) => each.id));
    list.focus(index);
    await render();
  };
  const rows = (): string[] => [...host.querySelectorAll('app-film-list .row')].map(textOf);
  const tiles = (): HTMLElement[] => [...host.querySelectorAll<HTMLElement>('app-film-grid .tile')];

  beforeAll(() => {
    stubLayout();
  });

  afterAll(() => {
    vi.unstubAllGlobals();
  });

  beforeEach(() => {
    roots = [filmsRoot];
    films = [
      film(1, 'Iron Tide', { year: 1984, directors: 'Nora Halvorsen' }),
      film(2, 'Morning Fog', { year: 1988, status: 'confirmed', seen: true, rating: 5 }),
    ];
    details = [];
    worker = new FakeWorkerClient();
    worker.respond('listRoots', () => roots);
    worker.respond('getStatus', () => status({ titleCount: films.length }));
    worker.respond('getSettings', () => DEFAULT_SETTINGS);
    worker.respond('updateSettings', () => DEFAULT_SETTINGS);
    worker.respond('searchTitles', ({ query }) => ({
      ids: Int32Array.from(
        films.filter((each) => each.name.toLowerCase().includes(query)).map((each) => each.id),
      ),
      elapsedMs: 1,
    }));
    worker.respond('getTitles', (ids) => films.filter((each) => ids.includes(each.id)));
    worker.respond('getTitle', (id) => details.find((each) => each.id === id) ?? null);
    desktop = { ...fakeDesktop };
    TestBed.configureTestingModule({
      providers: [
        provideRouter([{ path: '**', component: FilmsPage }]),
        { provide: WorkerClient, useValue: worker },
        { provide: DESKTOP, useValue: desktop },
      ],
    });
  });

  it('asks for a folder first, and says that nothing is read unasked', async () => {
    roots = [];
    films = [];
    await mount();

    expect(text('.empty h2')).toBe('List the folders that hold your films');
    expect(text('.empty p')).toBe(
      'Only these folders are ever read. Their files are opened only when you ask for a scan.',
    );
  });

  it('lists the folder chosen, then shows the page where it is scanned', async () => {
    roots = [];
    films = [];
    await mount();
    desktop.pickFolder = () => Promise.resolve('D:\\Media\\Films');
    worker.respond('addRoot', () => filmsRoot);

    button('Add folder…').click();
    await render();

    expect(worker.callsTo('addRoot')).toEqual([['D:\\Media\\Films', 'films']]);
    expect(worker.callsTo('scanRoot')).toEqual([]);
    expect(TestBed.inject(Router).url).toBe('/folders');
  });

  it('says why a folder is refused', async () => {
    roots = [];
    films = [];
    await mount();
    desktop.pickFolder = () => Promise.resolve('D:\\Media');
    worker.respond('addRoot', () => Promise.reject(new Error('Not a folder that can be read')));

    button('Add folder…').click();
    await render();

    expect(text('.error-text')).toBe('Not a folder that can be read');
  });

  it('points to the Folders page while a folder is listed and no film is', async () => {
    films = [];
    await mount();

    expect(text('.empty h2')).toBe('No films yet');
    expect(host.querySelector('.empty a')?.getAttribute('href')).toBe('/folders');
  });

  it('lists the films of a catalog whose folders were taken off the list', async () => {
    roots = [];
    await mount();

    expect(host.querySelector('app-film-list')).not.toBeNull();
  });

  it('searches as the query is typed, and says when nothing matches', async () => {
    await mount();

    await type('morning');
    expect(Array.from(TestBed.inject(FilmsStore).ids())).toEqual([2]);
    // The rows are asked for with what is searched for: they say why they match it.
    expect(worker.callsTo('getTitles').at(-1)?.[1]).toBe('morning');
    expect(text('app-status-bar')).toBe('1 of 2 films');

    await type('zzz');
    expect(text('.empty h2')).toBe('No films match “zzz”');
  });

  it('shows what is known of each film in its row', async () => {
    films = [
      film(1, 'Iron Tide', { year: 1984, directors: 'Nora Halvorsen', copies: 2, extras: 3 }),
      film(2, 'Morning Fog', { year: 1988, rating: 5, match: 'Claire Bennett as Clara Moss' }),
      film(3, 'Cold Harbor', { availability: 'missing', durationMs: null }),
      film(4, 'Linden', { availability: 'none', copies: 0, durationMs: null }),
    ];
    await mount();
    await focus(0);

    expect(rows()).toEqual([
      'Iron Tide 2 copies, 3 extras 1984 Nora Halvorsen 117 min 2026-11-30',
      'Morning Fog Claire Bennett as Clara Moss 5 1988 117 min 2026-11-30',
      'Cold Harbor Missing 2026-11-30',
      'Linden No file 2026-11-30',
    ]);
    expect(host.querySelectorAll('.mark.proposed')).toHaveLength(4);
    expect(text('app-status-bar')).toBe('4 films');
  });

  it('sorts by the column that is pressed, the latest first when by date added', async () => {
    await mount();
    const sort = TestBed.inject(PreferencesStore).titleSort;

    button('Sort by Year').click();
    expect(sort()).toEqual({ field: 'year', direction: 'asc' });
    button('Sort by Year').click();
    expect(sort()).toEqual({ field: 'year', direction: 'desc' });
    button('Sort by Added').click();
    expect(sort()).toEqual({ field: 'added', direction: 'desc' });
    await render();

    expect(worker.callsTo('searchTitles').at(-1)).toEqual([
      { query: '', sort: { field: 'added', direction: 'desc' } },
    ]);
  });

  it('shows the films as a grid of posters when asked, with what the list says of each', async () => {
    films = [
      film(1, 'Iron Tide', {
        year: 1984,
        directors: 'Nora Halvorsen',
        status: 'confirmed',
        seen: true,
        rating: 4,
        poster: '1.jpg',
        lookedUpAt: 42,
      }),
      film(2, 'Morning Fog', { year: 1988, match: 'Claire Bennett as Clara Moss' }),
      film(3, 'Cold Harbor', { availability: 'missing' }),
    ];
    await mount();
    expect(button('Details').getAttribute('aria-pressed')).toBe('true');

    button('Grid').click();
    await focus(0);

    expect(TestBed.inject(PreferencesStore).titleView()).toBe('grid');
    expect(button('Grid').getAttribute('aria-pressed')).toBe('true');
    expect(button('Details').getAttribute('aria-pressed')).toBe('false');
    expect(host.querySelector('app-film-list')).toBeNull();
    expect(tiles().map(textOf)).toEqual([
      'Iron Tide 1984 · Nora Halvorsen 4',
      'Morning Fog 1988 · Claire Bennett as Clara Moss',
      'Missing Cold Harbor',
    ]);
    expect(tiles()[0]?.querySelector('img')?.getAttribute('src')).toBe('poster://film/1.jpg?v=42');
    expect(host.querySelectorAll('app-film-grid .placeholder')).toHaveLength(2);
    expect(host.querySelectorAll('app-film-grid .mark')).toHaveLength(2);
    // The film the keyboard is on is shown beside the grid, as beside the list.
    expect(host.querySelector('app-film-detail')).not.toBeNull();

    // The grid sorts too, though it has no columns.
    button('Sort by Year').click();
    expect(TestBed.inject(PreferencesStore).titleSort()).toEqual({
      field: 'year',
      direction: 'asc',
    });

    button('Details').click();
    await render();
    expect(host.querySelector('app-film-grid')).toBeNull();
    expect(rows()).toHaveLength(3);
  });

  it('opens in the view chosen last time', async () => {
    worker.respond('getSettings', () => ({ ...DEFAULT_SETTINGS, titleView: 'grid' as const }));
    await TestBed.inject(PreferencesStore).load();

    await mount();

    expect(host.querySelector('app-film-grid')).not.toBeNull();
    expect(host.querySelector('app-film-list')).toBeNull();
  });

  it('shows the film clicked in the grid, moves with the arrows and plays on a double click', async () => {
    const opened: number[] = [];
    desktop.openFile = (id) => {
      opened.push(id);
      return Promise.resolve();
    };
    details = [
      detail(1, 'Iron Tide', { year: 1984 }),
      detail(2, 'Morning Fog', {
        year: 1988,
        files: [{ file: file(21, 'Morning Fog.mkv'), extra: false, part: null, version: '' }],
      }),
    ];
    TestBed.inject(PreferencesStore).titleView.set('grid');
    await mount();

    tiles()[1]?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await render();
    expect(host.querySelector<HTMLInputElement>('app-film-detail .title')?.value).toBe(
      'Morning Fog',
    );
    expect(tiles()[1]?.getAttribute('aria-selected')).toBe('true');

    // One column here, where nothing has a width: up is the film before.
    host
      .querySelector('app-film-grid cdk-virtual-scroll-viewport')
      ?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp' }));
    await render();
    expect(host.querySelector<HTMLInputElement>('app-film-detail .title')?.value).toBe('Iron Tide');

    tiles()[1]?.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    await render();
    expect(opened).toEqual([21]);
  });

  it('shows the film the keyboard is on beside the list, and reads it again when films change', async () => {
    details = [detail(1, 'Iron Tide', { year: 1984 })];
    await mount();
    expect(host.querySelector('app-film-detail')).toBeNull();

    await focus(0);
    expect(host.querySelector<HTMLInputElement>('app-film-detail .title')?.value).toBe('Iron Tide');

    details = [detail(1, 'Iron Tide: The Director’s Cut', { year: 1984 })];
    worker.emit('titlesChanged', { ids: [1] });
    await render();

    expect(host.querySelector<HTMLInputElement>('app-film-detail .title')?.value).toBe(
      'Iron Tide: The Director’s Cut',
    );
  });

  it('plays the first copy on disk of the film on Enter, and shows it in its folder with Shift', async () => {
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
    details = [
      detail(1, 'Iron Tide', {
        files: [
          { file: file(11, 'Trailer.mkv'), extra: true, part: null, version: '' },
          {
            file: file(12, 'gone.mkv', { state: 'missing' }),
            extra: false,
            part: null,
            version: '',
          },
          { file: file(13, 'Iron Tide.mkv'), extra: false, part: null, version: '' },
        ],
      }),
    ];
    await mount();
    await focus(0);
    const viewport = host.querySelector('cdk-virtual-scroll-viewport');

    viewport?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    await render();
    viewport?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', shiftKey: true }));
    await render();

    expect(opened).toEqual([13]);
    expect(revealed).toEqual([11]);
  });

  it('says so when no file of the film can be played', async () => {
    details = [detail(1, 'Iron Tide')];
    await mount();
    await focus(0);

    host
      .querySelector('cdk-virtual-scroll-viewport')
      ?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    await render();

    expect(text('app-status-bar .faint')).toBe('None of the files of this film is on disk.');
  });

  it('writes the catalog to a file when asked, and says what it wrote', async () => {
    await mount();
    desktop.exportCatalog = () =>
      Promise.resolve({
        path: 'D:\\VideoDB 2026-11-30.json',
        titles: 420,
        shows: 150,
        files: 3_998,
      });

    button('Export…').click();
    await render();

    expect(text('app-status-bar .faint')).toBe(
      'Exported 420 films, 150 shows and 3,998 files to D:\\VideoDB 2026-11-30.json',
    );

    desktop.exportCatalog = () =>
      Promise.reject(
        new Error("Error invoking remote method 'catalog:export': Error: The disk is full."),
      );
    button('Export…').click();
    await render();

    expect(text('app-status-bar .faint')).toBe('Cannot export the catalog: The disk is full.');

    desktop.exportCatalog = () => Promise.resolve(null);
    button('Export…').click();
    await render();

    expect(host.querySelector('app-status-bar .faint')).toBeNull();
  });

  /** As the worker says when scans, checks or lookups move on. */
  const say = async (changes: Parameters<typeof status>[0]): Promise<void> => {
    worker.emit('status', status({ titleCount: films.length, ...changes }));
    await render();
  };
  /** A button of the news above the films; of the news `selector` says. */
  const newsButton = (label: string, selector = '.news'): HTMLButtonElement | undefined =>
    [...host.querySelectorAll<HTMLButtonElement>(`${selector} button`)].find(
      (candidate) =>
        candidate.textContent.trim() === label || candidate.getAttribute('aria-label') === label,
    );

  describe('looking up the films shown', () => {
    const panel = (): HTMLElement | null => host.querySelector('app-many-lookups .panel');
    const panelButton = (label: string): HTMLButtonElement | undefined =>
      [...host.querySelectorAll<HTMLButtonElement>('app-many-lookups button')].find(
        (candidate) => candidate.textContent.trim() === label,
      );

    beforeEach(() => {
      worker.respond('getStatus', () => status({ titleCount: films.length, lookupReady: true }));
      worker.respond('planLookups', (ids) => ({ titles: ids.length, withoutYear: 1 }));
      worker.respond('lookUpMany', () => lookupReport());
      worker.respond('cancelLookups', () => undefined);
    });

    it('says what it would do and sends nothing, then looks up the films shown once asked', async () => {
      await mount();

      button('Look up…').click();
      await render();

      expect(panel()).not.toBeNull();
      expect(worker.callsTo('planLookups')).toEqual([[[1, 2], 'film']]);
      expect(textOf(host.querySelector('app-many-lookups .plan'))).toBe(
        'These 2 films were never looked up. ' +
          '1 film has no year: it is not sent, and goes straight to the list to review.',
      );
      expect(textOf(host.querySelector('app-many-lookups .rules'))).toContain(
        'Each one is sent to TMDb by its title and its year, and nothing else.',
      );
      expect(worker.callsTo('lookUpMany')).toEqual([]);

      panelButton('Look up 1 film')?.click();
      await render();

      expect(worker.callsTo('lookUpMany')).toEqual([[[1, 2], 'film']]);
      expect(panel()).toBeNull();
    });

    it('says what of the films shown it leaves, and when there is nothing to look up', async () => {
      worker.respond('planLookups', () => ({ titles: 1, withoutYear: 0 }));
      await mount();
      button('Look up…').click();
      await render();
      expect(textOf(host.querySelector('app-many-lookups .plan'))).toBe(
        '1 film of the 2 shown was never looked up; the others are left as they are.',
      );
      panelButton('Cancel')?.click();
      await render();
      expect(worker.callsTo('lookUpMany')).toEqual([]);

      worker.respond('planLookups', () => ({ titles: 0, withoutYear: 0 }));
      button('Look up…').click();
      await render();
      expect(textOf(panel())).toContain('Every film shown was looked up already.');

      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
      await render();
      expect(panel()).toBeNull();
    });

    it('asks for a key first', async () => {
      worker.respond('getStatus', () => status({ titleCount: films.length }));
      await mount();

      button('Look up…').click();
      await render();

      expect(textOf(panel())).toContain('Looking films up needs a key for TMDb');
      expect(host.querySelector('app-many-lookups a')?.getAttribute('href')).toBe('/settings');
    });

    it('says how far the lookups are, and stops them when asked', async () => {
      await mount();

      await say({ lookups: { subject: 'film', done: 11, total: 320, matched: 9, missed: 2 } });
      expect(text('app-status-bar')).toContain('Looking up films on TMDb: 12 of 320…');

      button('Stop lookups').click();
      await render();

      expect(worker.callsTo('cancelLookups')).toHaveLength(1);
    });

    it('waits for the shows being looked up, and says nothing of them', async () => {
      await mount();

      await say({ lookups: { subject: 'show', done: 1, total: 40, matched: 1, missed: 0 } });
      expect(text('app-status-bar')).toContain('Looking up shows on TMDb: 2 of 40…');
      expect(button('Look up…').getAttribute('aria-disabled')).toBe('true');
      button('Look up…').click();
      await render();
      expect(panel()).toBeNull();
      expect(button('Look up…').title).toBe(
        'Shows are being looked up: one lookup of many runs at a time',
      );

      await say({ lastLookups: lookupReport({ subject: 'show' }) });
      expect(host.querySelector('.news.lookups')).toBeNull();
    });

    it('says what the lookups did, shows the films to review when asked, and goes when dismissed', async () => {
      await mount();

      await say({ lastLookups: lookupReport({ done: 320, total: 320, matched: 280, missed: 40 }) });
      expect(text('.news.lookups .news-text')).toBe(
        '320 films looked up on TMDb: 280 found, 40 to review.',
      );

      newsButton('Show the 40 to review', '.news.lookups')?.click();
      await render();
      expect(TestBed.inject(FilmsStore).query()).toBe('is:unmatched');
      expect(newsButton('Show the 40 to review', '.news.lookups')).toBeUndefined();

      newsButton('Dismiss', '.news.lookups')?.click();
      await render();
      expect(host.querySelector('.news.lookups')).toBeNull();
    });

    it('says why the lookups stopped', async () => {
      await mount();

      await say({
        lastLookups: lookupReport({
          outcome: 'failed',
          done: 120,
          total: 320,
          matched: 100,
          missed: 20,
          failed: 2,
          error: 'TMDb refused the key. Check it in Settings.',
        }),
      });

      expect(text('.news.lookups .news-text')).toBe(
        'The lookups stopped after 120 of 320 films. TMDb refused the key. Check it in Settings. ' +
          'Before that: 100 found, 20 to review. ' +
          '2 films could not be looked up: TMDb answered with an error. They are as they were.',
      );
      expect(host.querySelector('.news.lookups.problem')).not.toBeNull();
    });

    it('says why the lookups could not start', async () => {
      worker.respond('lookUpMany', () =>
        Promise.reject(new Error('Films are being looked up already.')),
      );
      await mount();
      button('Look up…').click();
      await render();

      panelButton('Look up 1 film')?.click();
      await render();

      expect(text('.news.lookups .news-text')).toBe(
        'Cannot look up the films: Films are being looked up already.',
      );
    });

    it('puts the keyboard on the next film when the one it is on leaves the list', async () => {
      films = [film(1, 'Iron Tide'), film(2, 'Morning Fog'), film(3, 'Cold Harbor')];
      await mount();
      await focus(1);

      // Morning Fog was looked up: it is not among the films to look up any more.
      films = films.filter((each) => each.id !== 2);
      worker.emit('titlesChanged', { ids: [2] });
      await render();
      expect(TestBed.inject(FilmsStore).focusedId()).toBe(3);

      // Another search is another list: the keyboard is on none of it.
      await type('iron');
      expect(TestBed.inject(FilmsStore).focusedId()).toBeUndefined();
    });
  });

  describe('rescans and changes in the film folders', () => {
    beforeEach(() => {
      worker.respond('rescan', () => rescanReport());
      worker.respond('cancelScan', () => undefined);
    });

    it('rescans the film folders, says how far it is, and stops when asked', async () => {
      await mount();

      button('Rescan').click();
      await render();
      expect(worker.callsTo('rescan')).toEqual([['films']]);

      await say({
        scan: { rootId: 1, phase: 'reading', done: 11, total: 340 },
        rescan: { kind: 'films', folder: 1, folders: 2 },
      });
      expect(text('app-status-bar')).toContain(
        'Rescanning the film folders, 1 of 2: Reading file 12 of 340…',
      );
      button('Stop rescan').click();
      await render();

      expect(worker.callsTo('cancelScan')).toHaveLength(1);
    });

    it('says what the rescan did, shows the new films when asked, and goes when dismissed', async () => {
      await mount();

      await say({
        lastRescan: {
          films: rescanReport({
            counts: { ...NO_COUNTS, found: 500, added: 3, moved: 1, unchanged: 496 },
            newTitles: 2,
          }),
          series: null,
        },
      });
      expect(text('.news-text')).toBe(
        'The film folders were scanned again: 3 new, 1 renamed or moved, 496 unchanged.',
      );

      newsButton('Show 2 new films')?.click();
      await render();
      expect(TestBed.inject(FilmsStore).query()).toBe('is:new');
      expect(worker.callsTo('searchTitles').at(-1)?.[0]).toMatchObject({ query: 'is:new' });
      expect(newsButton('Show 2 new films')).toBeUndefined();

      newsButton('Dismiss')?.click();
      await render();
      expect(host.querySelector('.news')).toBeNull();
    });

    it('says what a stopped rescan did, and which folders it left as they were', async () => {
      await mount();

      await say({
        lastRescan: {
          films: rescanReport({
            outcome: 'canceled',
            counts: { ...NO_COUNTS, found: 9, added: 4 },
            held: ['D:\\Media\\Films'],
            unreachable: ['X:\\Films'],
          }),
          series: null,
        },
      });

      expect(text('.news-text')).toBe(
        'The rescan of the film folders stopped before its end: 4 new. Files it did not reach are as they were. ' +
          'Not reachable, so not scanned: X:\\Films. ' +
          'Nothing was changed in D:\\Media\\Films: the Folders page says why, and what to do.',
      );
      expect(host.querySelector('.news a')?.getAttribute('href')).toBe('/folders');
    });

    it('says what changed in the film folders since their last scan, and rescans them on request', async () => {
      await mount();

      await say({
        changes: {
          films: folderChanges({ added: 3, gone: 1, unreachable: 1, unscanned: 2 }),
          series: null,
        },
      });
      expect(text('.news-text')).toBe(
        'Files in the film folders changed since their last scan: 3 new, 1 gone. ' +
          '2 folders were never scanned. 1 folder could not be reached.',
      );

      newsButton('Rescan')?.click();
      await render();
      expect(worker.callsTo('rescan')).toEqual([['films']]);
    });

    it('says nothing when the film folders did not change, nor of series folders', async () => {
      await mount();

      await say({
        changes: { films: folderChanges(), series: folderChanges({ kind: 'series', added: 9 }) },
      });

      expect(host.querySelector('.news')).toBeNull();
    });

    it('says why the film folders could not be scanned again', async () => {
      worker.respond('rescan', () => Promise.reject(new Error('A scan is already running.')));
      await mount();

      button('Rescan').click();
      await render();

      expect(text('.news-text')).toBe(
        'Cannot scan the film folders again: A scan is already running.',
      );
    });

    it('offers no rescan while another scan runs, nor without a film folder', async () => {
      await mount();
      await say({ scan: { rootId: 1, phase: 'listing', done: 0, total: 0 } });
      expect(button('Rescan').getAttribute('aria-disabled')).toBe('true');
      button('Rescan').click();
      await render();
      expect(worker.callsTo('rescan')).toEqual([]);
      expect(text('app-status-bar')).toContain('Scanning: Listing files…');

      roots = [{ ...filmsRoot, kind: 'series' }];
      worker.emit('rootsChanged', null);
      await render();
      expect(() => button('Rescan')).toThrow();
    });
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

  it('fetches film rows once on a query change, after search results arrive', async () => {
    await mount();
    await focus(0);
    const before = worker.callsTo('getTitles').length;

    const search = Promise.withResolvers<{ ids: Int32Array; elapsedMs: number }>();
    worker.respond('searchTitles', () => search.promise);
    await type('cold');
    expect(worker.callsTo('getTitles')).toHaveLength(before);

    search.resolve({ ids: Int32Array.of(2), elapsedMs: 1 });
    await render();

    expect(worker.callsTo('getTitles').slice(before)).toEqual([[[2], 'cold']]);
  });

  it('skips background searches while inactive and refreshes once shown again', async () => {
    await mount();
    const before = worker.callsTo('searchTitles').length;

    fixture.destroy();
    worker.emit('titlesChanged', { ids: [1] });
    await settle();
    expect(worker.callsTo('searchTitles')).toHaveLength(before);

    await mount();
    expect(worker.callsTo('searchTitles')).toHaveLength(before + 1);
  });

  it('keeps grid poster elements mounted across refreshes', async () => {
    films = [
      film(1, 'Iron Tide', { poster: '1.jpg', lookedUpAt: 42 }),
      film(2, 'Cold Harbor', { poster: '2.jpg', lookedUpAt: 42 }),
    ];
    TestBed.inject(PreferencesStore).titleView.set('grid');
    await mount();
    await focus(0);
    const firstPoster = tiles()[0]?.querySelector('img');
    expect(firstPoster).not.toBeNull();

    films = [...films, film(3, 'Glass City', { poster: '3.jpg', lookedUpAt: 42 })];
    worker.emit('titlesChanged', { ids: [3] });
    await render();

    expect(tiles()[0]?.querySelector('img')).toBe(firstPoster);
  });

  it('recovers cleanly when the worker reconnects during an in-flight call', async () => {
    await mount();
    await focus(0);
    const pending = Promise.withResolvers<{ ids: Int32Array; elapsedMs: number }>();
    let calls = 0;
    worker.respond('searchTitles', () => {
      calls++;
      if (calls === 1) {
        return pending.promise;
      }
      return { ids: Int32Array.of(2), elapsedMs: 1 };
    });

    await type('cold');
    worker.reconnect();
    await render();

    expect(Array.from(TestBed.inject(FilmsStore).ids())).toEqual([2]);
  });
});
