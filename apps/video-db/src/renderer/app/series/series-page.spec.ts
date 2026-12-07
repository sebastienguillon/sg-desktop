import type { ComponentFixture } from '@angular/core/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import type { DesktopBridge } from '@shared/desktop-api';
import type {
  LibraryRoot,
  LookupReport,
  RescanReport,
  ShowDetail,
  ShowSummary,
  TitleFile,
} from '@shared/model';
import { DEFAULT_SETTINGS, NO_COUNTS } from '@shared/model';
import { DESKTOP } from '../core/desktop';
import { SeriesStore } from '../core/series-store';
import { WorkerClient } from '../core/worker-client';
import { FakeWorkerClient, fakeDesktop, settle } from '../testing/fake-worker-client';
import {
  episode,
  file,
  filmsRoot,
  seriesRoot,
  show,
  showRow,
  status,
  stubLayout,
  textOf,
} from '../testing/fixtures';
import { SeriesPage } from './series-page';

const rescanReport = (changes: Partial<RescanReport> = {}): RescanReport => ({
  kind: 'series',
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
  subject: 'show',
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

/** A copy of an episode, on disk unless said otherwise. */
const copy = (id: number, name: string, missing = false): TitleFile => ({
  file: file(id, name, { dir: 'Harbor Street', state: missing ? 'missing' : 'present' }),
  extra: false,
  part: null,
  version: '',
});

describe('SeriesPage', () => {
  let fixture: ComponentFixture<SeriesPage>;
  let host: HTMLElement;
  let worker: FakeWorkerClient;
  let roots: LibraryRoot[];
  let shows: ShowSummary[];
  let details: ShowDetail[];
  let desktop: { -readonly [K in keyof DesktopBridge]: DesktopBridge[K] };

  /** Twice: what the page asks the worker when it is first drawn is drawn in turn. */
  const render = async (): Promise<void> => {
    for (let round = 0; round < 2; round++) {
      await settle();
      await fixture.whenStable();
    }
  };
  const mount = async (): Promise<void> => {
    fixture = TestBed.createComponent(SeriesPage);
    host = fixture.nativeElement as HTMLElement;
    await render();
  };
  const text = (selector: string): string => textOf(host.querySelector(selector));
  const texts = (selector: string): string[] => [...host.querySelectorAll(selector)].map(textOf);
  const button = (label: string, scope = ''): HTMLButtonElement => {
    const found = [...host.querySelectorAll<HTMLButtonElement>(`${scope} button`)].find(
      (candidate) =>
        candidate.textContent.trim() === label || candidate.getAttribute('aria-label') === label,
    );
    if (found === undefined) {
      throw new Error(`No button "${label}"`);
    }
    return found;
  };
  const click = async (label: string, scope = ''): Promise<void> => {
    button(label, scope).click();
    await render();
  };
  /** Types in a field, then leaves it: what is typed is saved then. */
  const change = async (field: HTMLInputElement | null | undefined, value: string) => {
    if (field === null || field === undefined) {
      throw new Error('No such field');
    }
    field.value = value;
    field.dispatchEvent(new Event('change'));
    await render();
  };
  const check = async (box: HTMLInputElement | null | undefined, on = true): Promise<void> => {
    if (box === null || box === undefined) {
      throw new Error('No such box');
    }
    box.checked = on;
    box.dispatchEvent(new Event('change'));
    await render();
  };
  const type = async (field: HTMLInputElement | null, query: string): Promise<void> => {
    if (field === null) {
      throw new Error('No search field');
    }
    field.value = query;
    field.dispatchEvent(new Event('input'));
    await render();
  };
  /** Loads the rows and puts the keyboard on row `index`. */
  const focus = async (index: number): Promise<void> => {
    const { list } = TestBed.inject(SeriesStore);
    list.ensureLoaded(shows.map((each) => each.id));
    list.focus(index);
    await render();
  };
  const rows = (): string[] => texts('app-show-list .row');
  /** The line of the episode whose code is `code`. */
  const line = (code: string): HTMLElement => {
    const found = [...host.querySelectorAll<HTMLElement>('app-show-detail .episode')].find(
      (each) => textOf(each.querySelector('.code')) === code,
    );
    if (found === undefined) {
      throw new Error(`No episode ${code}`);
    }
    return found;
  };
  const say = async (changes: Parameters<typeof status>[0]): Promise<void> => {
    worker.emit('status', status({ showCount: shows.length, ...changes }));
    await render();
  };

  beforeAll(() => {
    stubLayout();
  });

  afterAll(() => {
    vi.unstubAllGlobals();
  });

  beforeEach(() => {
    roots = [filmsRoot, seriesRoot];
    shows = [
      showRow(1, 'Harbor Street', { year: 1991, episodes: 3, seen: 1, seasons: 2 }),
      showRow(2, 'Night Signal', { year: 1961, episodes: 2, seen: 2, status: 'confirmed' }),
    ];
    details = [
      show(1, 'Harbor Street', {
        year: 1991,
        episodes: [
          episode(11, 1, 1, 'The Harbor Pilot', {
            seen: true,
            files: [copy(111, 'Harbor Street S01E01.avi')],
          }),
          episode(12, 1, 2, 'The Nightwatch', { files: [copy(121, 'Harbor Street S01E02.avi')] }),
          episode(13, 2, 1, 'The Departure', {
            availability: 'missing',
            files: [copy(131, 'Harbor Street S02E01.avi', true)],
          }),
        ],
      }),
      show(2, 'Night Signal', { year: 1961, status: 'confirmed' }),
    ];
    worker = new FakeWorkerClient();
    worker.respond('listRoots', () => roots);
    worker.respond('getStatus', () => status({ showCount: shows.length }));
    worker.respond('getSettings', () => DEFAULT_SETTINGS);
    worker.respond('searchShows', ({ query }) => {
      const words = query.replace(/^title:"(.*)"$/, '$1').toLowerCase();
      return {
        ids: Int32Array.from(
          shows.filter((each) => each.name.toLowerCase().includes(words)).map((each) => each.id),
        ),
        elapsedMs: 1,
      };
    });
    worker.respond('getShows', (ids) => shows.filter((each) => ids.includes(each.id)));
    worker.respond('getShow', (id) => details.find((each) => each.id === id) ?? null);
    worker.respond('updateTitle', () => undefined);
    worker.respond('updateEpisode', () => undefined);
    worker.respond('setEpisodesSeen', () => undefined);
    worker.respond('deleteTitle', () => undefined);
    worker.respond('moveEpisodes', (_ids, to) => (typeof to === 'number' ? to : 3));
    desktop = { ...fakeDesktop };
    TestBed.configureTestingModule({
      providers: [
        provideRouter([{ path: '**', component: SeriesPage }]),
        { provide: WorkerClient, useValue: worker },
        { provide: DESKTOP, useValue: desktop },
      ],
    });
  });

  it('asks for a series folder first, lists the one chosen and shows the page where it is scanned', async () => {
    roots = [filmsRoot];
    shows = [];
    await mount();

    expect(text('.empty h2')).toBe('List the folders that hold your series');
    expect(text('.empty p')).toBe(
      'Each folder in them is taken for a show. Only these folders are ever read, and only when you ask for a scan.',
    );
    expect(host.querySelector('.toolbar .toolbar-actions button')).toBeNull();

    desktop.pickFolder = () => Promise.resolve('D:\\Media\\Series');
    worker.respond('addRoot', () => seriesRoot);
    await click('Add folder…');

    expect(worker.callsTo('addRoot')).toEqual([['D:\\Media\\Series', 'series']]);
    expect(worker.callsTo('scanRoot')).toEqual([]);
    expect(TestBed.inject(Router).url).toBe('/folders');
  });

  it('points to the Folders page while a series folder is listed and no show is', async () => {
    shows = [];
    await mount();

    expect(text('.empty h2')).toBe('No shows yet');
    expect(host.querySelector('.empty a')?.getAttribute('href')).toBe('/folders');
  });

  it('lists the shows with their year, episodes and how many were seen, and searches them', async () => {
    await mount();
    await focus(0);

    expect(rows()).toEqual([
      'Harbor Street 2 seasons 1991 3 1 2026-12-05',
      'Night Signal 1961 2 All 2026-12-05',
    ]);
    expect(text('app-status-bar')).toContain('2 shows');

    await type(host.querySelector('app-search-bar input'), 'signal');
    expect(worker.callsTo('searchShows').at(-1)?.[0]).toEqual({
      query: 'signal',
      sort: { field: 'name', direction: 'asc' },
    });
    expect(text('app-status-bar')).toContain('1 of 2 shows');

    await type(host.querySelector('app-search-bar input'), 'nowhere');
    expect(text('.empty h2')).toBe('No shows match “nowhere”');
  });

  it('opens the lookup of the show, which needs a key for TMDb first', async () => {
    await mount();
    await focus(0);
    expect(text('app-show-detail .lookup')).toBe('Look up on TMDb…');

    await click('Look up on TMDb…', 'app-show-detail .lookup');

    expect(host.querySelector('app-title-lookup dialog')?.hasAttribute('open')).toBe(true);
    expect(text('app-title-lookup h2')).toBe('Look “Harbor Street” up on TMDb');
    expect(text('app-title-lookup dialog')).toContain('Looking a show up needs a key for TMDb');
    expect(worker.callsTo('findMatches')).toEqual([]);
  });

  it('shows what a lookup found: poster, links, who created it, its cast, and the episodes it did not find', async () => {
    const [harbor] = details;
    const [pilot, nightwatch, departure] = harbor?.episodes ?? [];
    if (
      harbor === undefined ||
      pilot === undefined ||
      nightwatch === undefined ||
      departure === undefined
    ) {
      throw new Error('No Harbor Street');
    }
    details[0] = {
      ...harbor,
      tmdbId: 5200,
      imdbId: 'tt0105200',
      poster: '1.jpg',
      lookedUpAt: new Date(2026, 11, 5, 10).getTime(),
      credits: [
        { role: 'director', name: 'Arthur Cole', character: '' },
        { role: 'director', name: 'Samir Patel', character: '' },
        { role: 'actor', name: 'Samir Patel', character: 'Samir Patel' },
        { role: 'actor', name: 'Owen Grant', character: 'Miles Parker' },
      ],
      episodes: [
        { ...pilot, lookedUp: true, aired: '1991-06-12' },
        { ...nightwatch, lookedUp: true },
        { ...departure, lookedUp: false },
      ],
    };
    await mount();
    await focus(0);

    expect(host.querySelector<HTMLImageElement>('app-show-detail img.poster')?.src).toContain(
      '1.jpg',
    );
    expect(text('app-show-detail .lookup')).toBe(
      'Look up again… TMDb IMDb looked up 2026-12-05 · 2 of 3 episodes found',
    );
    expect(
      [...host.querySelectorAll('app-show-detail .lookup a')].map((link) =>
        link.getAttribute('href'),
      ),
    ).toEqual(['https://www.themoviedb.org/tv/5200', 'https://www.imdb.com/title/tt0105200/']);
    expect(texts('app-show-detail .summary')).toEqual([
      'S01E01 The Harbor Pilot 1991-06-12 22 min',
      'S01E02 The Nightwatch 22 min',
      'S02E01 The Departure Not on TMDb Missing 22 min',
    ]);
    expect(text('app-show-detail .names')).toBe('Arthur Cole, Samir Patel');
    expect(texts('app-show-detail .cast .credit')).toEqual([
      'Samir Patel Samir Patel',
      'Owen Grant Miles Parker',
    ]);
  });

  it('shows the seasons and episodes of the show the keyboard is on', async () => {
    await mount();
    await focus(0);

    expect(host.querySelector<HTMLInputElement>('app-show-detail .title')?.value).toBe(
      'Harbor Street',
    );
    expect(host.querySelector<HTMLInputElement>('app-show-detail .year')?.value).toBe('1991');
    expect(text('app-show-detail .state')).toBe(
      'Proposed from the folder names Confirm 1 of 3 episodes seen',
    );
    expect(texts('app-show-detail .season-head')).toEqual([
      'Season 1 1 of 2 episodes seen All seen',
      'Season 2 1 episode All seen',
    ]);
    expect(texts('app-show-detail .summary')).toEqual([
      'S01E01 The Harbor Pilot 22 min',
      'S01E02 The Nightwatch 22 min',
      'S02E01 The Departure Missing 22 min',
    ]);
    expect(line('S02E01').querySelector<HTMLButtonElement>('[aria-label="Play"]')?.disabled).toBe(
      true,
    );
  });

  it('marks episodes seen one at a time or a season at once', async () => {
    await mount();
    await focus(0);

    await check(line('S01E02').querySelector('.seen-box'));
    expect(worker.callsTo('setEpisodesSeen')).toEqual([[[12], true]]);

    await check(line('S01E01').querySelector('.seen-box'), false);
    expect(worker.callsTo('setEpisodesSeen').at(-1)).toEqual([[11], false]);

    host.querySelectorAll<HTMLButtonElement>('app-show-detail .season-head button')[0]?.click();
    await render();
    expect(worker.callsTo('setEpisodesSeen').at(-1)).toEqual([[11, 12], true]);
  });

  it('renames, dates and confirms the show', async () => {
    await mount();
    await focus(0);

    await change(host.querySelector<HTMLInputElement>('app-show-detail .title'), ' Harbor Street ');
    expect(worker.callsTo('updateTitle')).toEqual([]);
    await change(
      host.querySelector<HTMLInputElement>('app-show-detail .title'),
      'Harbor Street (US)',
    );
    await change(host.querySelector<HTMLInputElement>('app-show-detail .year'), '19');
    expect(host.querySelector<HTMLInputElement>('app-show-detail .year')?.value).toBe('1991');
    await change(host.querySelector<HTMLInputElement>('app-show-detail .year'), '1992');
    await click('Confirm', 'app-show-detail');

    expect(worker.callsTo('updateTitle')).toEqual([
      [1, { name: 'Harbor Street (US)' }],
      [1, { year: 1992 }],
      [1, { status: 'confirmed' }],
    ]);
  });

  it('opens an episode to place it, title it, and see its files', async () => {
    await mount();
    await focus(0);
    expect(host.querySelector('app-show-detail .more')).toBeNull();

    line('S01E02').querySelector<HTMLButtonElement>('.summary')?.click();
    await render();
    const opened = line('S01E02');
    const [season, number] = [...opened.querySelectorAll<HTMLInputElement>('.place .number')];
    expect(season?.value).toBe('1');
    expect(number?.value).toBe('2');
    expect(texts('app-show-detail .more .file-name')).toEqual(['Harbor Street S01E02.avi']);

    await change(season, '3');
    await change(number, 'two');
    expect(number?.value).toBe('2');
    await change(opened.querySelector<HTMLInputElement>('.aired'), '1992-07-05');
    await change(opened.querySelector<HTMLInputElement>('.aired'), 'July');
    await change(
      opened.querySelector<HTMLInputElement>('[aria-label="Title of the episode"]'),
      ' The Night Watch ',
    );

    expect(worker.callsTo('updateEpisode')).toEqual([
      [12, { season: 3 }],
      [12, { aired: '1992-07-05' }],
      [12, { name: 'The Night Watch' }],
    ]);

    opened.querySelector<HTMLButtonElement>('.summary')?.click();
    await render();
    expect(host.querySelector('app-show-detail .more')).toBeNull();
  });

  it('shows a frame of an episode from its line, taken the first time', async () => {
    const frame = '0123456789abcdef0123456789abcdef.jpg';
    worker.respond('takeFrame', () => frame);
    await mount();
    await focus(0);
    const frameButton = (code: string) =>
      line(code).querySelector<HTMLButtonElement>('[aria-label="Show a frame of the episode"]');
    expect(frameButton('S02E01')?.disabled).toBe(true);

    frameButton('S01E02')?.click();
    await render();

    expect(worker.callsTo('takeFrame')).toEqual([[121]]);
    expect(line('S01E02').querySelector('.more img.frame')?.getAttribute('src')).toBe(
      `poster://frame/${frame}`,
    );
    // Shown again, it is not taken again.
    line('S01E02').querySelector<HTMLButtonElement>('.summary')?.click();
    await render();
    frameButton('S01E02')?.click();
    await render();
    expect(worker.callsTo('takeFrame')).toHaveLength(1);
    expect(line('S01E02').querySelector('.more img.frame')).not.toBeNull();
  });

  it('gives the episodes checked to another show, then shows it', async () => {
    await mount();
    await focus(0);
    expect(host.querySelector('app-show-detail .selection')).toBeNull();

    await check(line('S01E02').querySelector('.line input[type=checkbox]'));
    await check(line('S02E01').querySelector('.line input[type=checkbox]'));
    expect(text('app-show-detail .selection')).toBe('2 checked Seen Not seen Of another show…');

    await click('Of another show…', 'app-show-detail');
    const dialog = host.querySelector('app-show-picker dialog');
    expect(dialog?.hasAttribute('open')).toBe(true);
    expect(text('app-show-picker h2')).toBe('Which show are these 2 episodes of?');
    // Not the show they are of.
    expect(texts('app-show-picker .name')).toEqual(['Night Signal']);

    await type(host.querySelector('app-show-picker input'), 'sign');
    expect(texts('app-show-picker .name')).toEqual(['A new show called “sign”', 'Night Signal']);
    expect(texts('app-show-picker .facts')).toEqual(['1961 · 2 episodes']);
    [...host.querySelectorAll<HTMLButtonElement>('app-show-picker button')]
      .find((each) => textOf(each.querySelector('.name')) === 'Night Signal')
      ?.click();
    await render();

    expect(worker.callsTo('moveEpisodes')).toEqual([[[12, 13], 2]]);
    expect(host.querySelector<HTMLInputElement>('app-show-detail .title')?.value).toBe(
      'Night Signal',
    );
  });

  it('gives the episodes checked to a new show named in the picker', async () => {
    await mount();
    await focus(0);
    host
      .querySelectorAll<HTMLInputElement>('app-show-detail .season-head input[type=checkbox]')[1]
      ?.click();
    await render();
    expect(text('app-show-detail .selection .checked')).toBe('1 checked');

    await click('Of another show…', 'app-show-detail');
    await type(host.querySelector('app-show-picker input'), 'Harbor Street: The Specials');
    await click('A new show called “Harbor Street: The Specials”', 'app-show-picker');

    expect(worker.callsTo('moveEpisodes')).toEqual([[[13], 'Harbor Street: The Specials']]);
  });

  it('plays the first episode not seen yet on Enter, and shows a file in its folder with Shift', async () => {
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
    await focus(0);
    const viewport = host.querySelector('app-show-list cdk-virtual-scroll-viewport');

    viewport?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    await render();
    viewport?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', shiftKey: true }));
    await render();

    expect(opened).toEqual([121]);
    expect(revealed).toEqual([111]);
  });

  it('removes an episode, or the show, once the user agrees', async () => {
    await mount();
    await focus(0);

    line('S01E02').querySelector<HTMLButtonElement>('.summary')?.click();
    await render();
    await click('Remove the episode…', 'app-show-detail');
    const episodeConfirm = host.querySelector<HTMLElement>(
      'app-show-detail .episode-foot [role="alertdialog"]',
    );
    expect(
      textOf(document.getElementById(episodeConfirm?.getAttribute('aria-labelledby') ?? '')),
    ).toBe(
      'Take this episode out of the catalog? Its files stay listed, and nothing is deleted on disk.',
    );
    expect(document.activeElement?.textContent.trim()).toBe('Cancel');
    await click('Remove the episode', 'app-show-detail');

    await click('Remove…', 'app-show-detail .foot');
    const showConfirm = host.querySelector<HTMLElement>(
      'app-show-detail .foot [role="alertdialog"]',
    );
    expect(
      textOf(document.getElementById(showConfirm?.getAttribute('aria-labelledby') ?? '')),
    ).toBe(
      'Take this show and its episodes out of the catalog? Their files stay listed, and nothing is deleted on disk.',
    );
    expect(document.activeElement?.textContent.trim()).toBe('Cancel');
    await click('Cancel', 'app-show-detail .foot');
    expect(document.activeElement?.textContent.trim()).toBe('Remove…');
    await click('Remove…', 'app-show-detail .foot');
    await click('Remove the show', 'app-show-detail .foot');

    expect(worker.callsTo('deleteTitle')).toEqual([[12], [1]]);
  });

  describe('looking up the shows listed', () => {
    const panel = (): HTMLElement | null => host.querySelector('app-many-lookups .panel');

    beforeEach(() => {
      worker.respond('getStatus', () => status({ showCount: shows.length, lookupReady: true }));
      worker.respond('planLookups', (ids) => ({ titles: ids.length, withoutYear: 0 }));
      worker.respond('lookUpMany', () => lookupReport());
      worker.respond('cancelLookups', () => undefined);
    });

    it('says what it would do and sends nothing, then looks up the shows listed once asked', async () => {
      await mount();

      await click('Look up…', '.toolbar');

      expect(panel()).not.toBeNull();
      expect(text('app-many-lookups h2')).toBe('Look up the shows listed on TMDb');
      expect(worker.callsTo('planLookups')).toEqual([[[1, 2], 'show']]);
      expect(text('app-many-lookups .plan')).toBe('These 2 shows were never looked up.');
      expect(text('app-many-lookups .rules')).toContain(
        'Each one is sent to TMDb by its name, and the year it began when it has one, and nothing else.',
      );
      expect(text('app-many-lookups .rules')).toContain(
        'and its episodes the titles TMDb has for them.',
      );
      expect(worker.callsTo('lookUpMany')).toEqual([]);

      await click('Look up 2 shows', 'app-many-lookups');

      expect(worker.callsTo('lookUpMany')).toEqual([[[1, 2], 'show']]);
      expect(panel()).toBeNull();
    });

    it('says how far the lookups are, and stops them when asked', async () => {
      await mount();

      await say({ lookups: { subject: 'show', done: 0, total: 127, matched: 0, missed: 0 } });
      expect(text('app-status-bar')).toContain('Looking up shows on TMDb: 1 of 127…');

      await click('Stop lookups', '.toolbar');
      expect(worker.callsTo('cancelLookups')).toHaveLength(1);
    });

    it('waits for the films being looked up, and says nothing of them', async () => {
      await mount();

      await say({ lookups: { subject: 'film', done: 3, total: 40, matched: 1, missed: 2 } });
      expect(button('Look up…', '.toolbar').getAttribute('aria-disabled')).toBe('true');
      await click('Look up…', '.toolbar');
      expect(panel()).toBeNull();

      await say({ lastLookups: lookupReport({ subject: 'film' }) });
      expect(host.querySelector('.news.lookups')).toBeNull();
    });

    it('says what the lookups did, shows the shows to review when asked, and goes when dismissed', async () => {
      await mount();

      await say({ lastLookups: lookupReport({ done: 127, total: 127, matched: 100, missed: 27 }) });
      expect(text('.news.lookups .news-text')).toBe(
        '127 shows looked up on TMDb: 100 found, 27 to review.',
      );

      await click('Show the 27 to review', '.news.lookups');
      expect(TestBed.inject(SeriesStore).query()).toBe('is:unmatched');

      await click('Dismiss', '.news.lookups');
      expect(host.querySelector('.news.lookups')).toBeNull();
    });

    it('says why the lookups could not start', async () => {
      worker.respond('lookUpMany', () =>
        Promise.reject(new Error('Films are being looked up already.')),
      );
      await mount();
      await click('Look up…', '.toolbar');

      await click('Look up 2 shows', 'app-many-lookups');

      expect(text('.news.lookups .news-text')).toBe(
        'Cannot look up the shows: Films are being looked up already.',
      );
    });

    it('says why a lookup of many left the show to look up by hand', async () => {
      details[0] = {
        ...(details[0] ?? show(1, 'Harbor Street')),
        year: null,
        lookupMiss: 'several',
      };
      details[1] = { ...(details[1] ?? show(2, 'Signal')), lookupMiss: 'no-exact' };
      await mount();

      await focus(0);
      expect(text('app-show-detail .miss')).toBe(
        'Left to look up by hand: TMDb has several shows by this name.',
      );
      await focus(1);
      expect(text('app-show-detail .miss')).toBe(
        'Left to look up by hand: TMDb has no show by exactly this name begun in 1961.',
      );
    });
  });

  describe('rescans of the series folders', () => {
    beforeEach(() => {
      worker.respond('rescan', () => rescanReport());
      worker.respond('cancelScan', () => undefined);
    });

    it('rescans the series folders, and stops when asked', async () => {
      await mount();

      await click('Rescan');
      expect(worker.callsTo('rescan')).toEqual([['series']]);

      await say({
        scan: { rootId: 2, phase: 'reading', done: 11, total: 340 },
        rescan: { kind: 'series', folder: 1, folders: 1 },
      });
      await click('Stop rescan');
      expect(worker.callsTo('cancelScan')).toHaveLength(1);
    });

    it('says what the rescan did, and shows the new shows when asked', async () => {
      await mount();

      await say({
        lastRescan: {
          films: null,
          series: rescanReport({
            counts: { ...NO_COUNTS, found: 13, added: 3, unchanged: 10 },
            newTitles: 1,
          }),
        },
      });
      expect(text('.news-text')).toBe(
        'The series folders were scanned again: 3 new, 10 unchanged.',
      );

      await click('Show 1 new show', '.news');
      expect(TestBed.inject(SeriesStore).query()).toBe('is:new');
      expect(worker.callsTo('searchShows').at(-1)?.[0]).toMatchObject({ query: 'is:new' });

      await click('Dismiss', '.news');
      expect(host.querySelector('.news')).toBeNull();
    });

    it('says nothing of the film folders', async () => {
      await mount();

      await say({
        lastRescan: {
          films: rescanReport({ kind: 'films', counts: { ...NO_COUNTS, found: 2, added: 2 } }),
          series: null,
        },
      });

      expect(host.querySelector('.news')).toBeNull();
    });
  });
});
