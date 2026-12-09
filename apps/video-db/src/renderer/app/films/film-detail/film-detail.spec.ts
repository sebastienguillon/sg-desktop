import type { ComponentFixture } from '@angular/core/testing';
import { TestBed } from '@angular/core/testing';
import type { DesktopBridge } from '@shared/desktop-api';
import type { Credit, FileSummary, TitleDetail, TitleFile } from '@shared/model';
import { DEFAULT_SETTINGS } from '@shared/model';
import { DESKTOP } from '../../core/desktop';
import { FileActions } from '../../core/file-actions';
import { FilmsStore } from '../../core/films-store';
import { WorkerClient } from '../../core/worker-client';
import { FakeWorkerClient, fakeDesktop, settle } from '../../testing/fake-worker-client';
import { detail, file, film, status, stubLayout, textOf } from '../../testing/fixtures';
import { FilmDetail } from './film-detail';

const vance: Credit = { role: 'director', name: 'Martin Vance', character: '' };
const arthur: Credit = { role: 'actor', name: 'Martin Vance', character: 'Arthur Bell' };
const clara: Credit = { role: 'actor', name: 'Claire Bennett', character: 'Clara Moss' };

describe('FilmDetail', () => {
  let fixture: ComponentFixture<FilmDetail>;
  let host: HTMLElement;
  let worker: FakeWorkerClient;
  let shown: TitleDetail;
  let desktop: { -readonly [K in keyof DesktopBridge]: DesktopBridge[K] };

  const render = async (): Promise<void> => {
    for (let round = 0; round < 2; round++) {
      await settle();
      await fixture.whenStable();
    }
  };
  const mount = async (): Promise<void> => {
    fixture = TestBed.createComponent(FilmDetail);
    fixture.componentRef.setInput('titleId', shown.id);
    host = fixture.nativeElement as HTMLElement;
    await render();
  };
  /** A field or a button, by what it says to assistive technology. */
  const field = (
    label: string,
    index = 0,
  ): HTMLInputElement | HTMLSelectElement | HTMLButtonElement => {
    const found = host.querySelectorAll<HTMLInputElement>(`[aria-label="${label}"]`)[index];
    if (found === undefined) {
      throw new Error(`No field "${label}"`);
    }
    return found;
  };
  /** Types `value` in a field and leaves it. */
  const enter = async (label: string, value: string, index = 0): Promise<void> => {
    const target = field(label, index);
    target.value = value;
    target.dispatchEvent(new Event('change'));
    await render();
  };
  const button = (label: string, index = 0): HTMLButtonElement => {
    const found = [...host.querySelectorAll('button')].filter(
      (candidate) =>
        candidate.textContent.trim() === label || candidate.getAttribute('aria-label') === label,
    )[index];
    if (found === undefined) {
      throw new Error(`No button "${label}"`);
    }
    return found;
  };
  const click = async (label: string, index = 0): Promise<void> => {
    button(label, index).click();
    await render();
  };
  /** As the worker does: what was saved is what `getTitle` gives next, and it says films changed. */
  const saved = async (next: TitleDetail): Promise<void> => {
    shown = next;
    worker.emit('titlesChanged', { ids: [next.id] });
    await render();
  };

  beforeAll(() => {
    stubLayout();
  });

  afterAll(() => {
    vi.unstubAllGlobals();
  });

  beforeEach(() => {
    shown = detail(1, 'Morning Fog', { year: 1988, credits: [vance, arthur, clara] });
    worker = new FakeWorkerClient();
    worker.respond('getTitle', () => shown);
    worker.respond('getSettings', () => DEFAULT_SETTINGS);
    worker.respond('searchTitles', () => ({ ids: Int32Array.of(1, 5), elapsedMs: 1 }));
    worker.respond('getTitles', (ids) =>
      [film(1, 'Morning Fog'), film(5, 'Paper Harbor', { year: 1991 })].filter((each) =>
        ids.includes(each.id),
      ),
    );
    for (const method of [
      'updateTitle',
      'setCredits',
      'updateTitleFile',
      'mergeTitles',
      'deleteTitle',
    ] as const) {
      worker.respond(method, () => undefined);
    }
    worker.respond('moveFile', () => 5);
    worker.respond('suggestPeople', (text) => (text === 'ben' ? ['Claire Bennett'] : []));
    worker.respond('getStatus', () => status({ lookupReady: true }));
    worker.respond('findMatches', () => []);
    desktop = { ...fakeDesktop };
    TestBed.configureTestingModule({
      providers: [
        { provide: WorkerClient, useValue: worker },
        { provide: DESKTOP, useValue: desktop },
      ],
    });
  });

  it('shows what the catalog knows of the film', async () => {
    shown = detail(1, 'Morning Fog', {
      year: 1988,
      originalName: 'Gray Harbor',
      otherNames: ['Morgennebel', 'Nebbia del mattino'],
      note: 'Best picture',
      credits: [vance, arthur, clara],
    });
    await mount();

    expect(field('Title').value).toBe('Morning Fog');
    expect(field('Year').value).toBe('1988');
    expect(field('Director').value).toBe('Martin Vance');
    expect(field('Actor', 1).value).toBe('Claire Bennett');
    expect(field('Character', 1).value).toBe('Clara Moss');
    expect(field('Original title').value).toBe('Gray Harbor');
    expect(field('Other titles, one per line').value).toBe('Morgennebel\nNebbia del mattino');
    expect(field('Note').value).toBe('Best picture');
    expect(host.querySelector('.count')?.textContent).toBe('2 of 10');
  });

  it('saves a new name and a new year when their field is left', async () => {
    await mount();

    await enter('Title', '  Morning Fog!  ');
    await enter('Year', '1989');
    await enter('Year', '');

    expect(worker.callsTo('updateTitle')).toEqual([
      [1, { name: 'Morning Fog!' }],
      [1, { year: 1989 }],
      [1, { year: null }],
    ]);
  });

  it('puts back a name that is empty and a year that is none, saving nothing', async () => {
    await mount();

    await enter('Title', '   ');
    await enter('Year', 'soon');
    await enter('Year', '12');

    expect(field('Title').value).toBe('Morning Fog');
    expect(field('Year').value).toBe('1988');
    expect(worker.callsTo('updateTitle')).toEqual([]);
  });

  it('shows what was saved rather than what was typed', async () => {
    await mount();

    await enter('Note', '  seen twice  ');
    expect(field('Note').value).toBe('  seen twice  ');

    await saved({ ...shown, note: 'seen twice' });
    expect(field('Note').value).toBe('seen twice');
  });

  it('confirms a proposed film, marks it seen and rates it', async () => {
    await mount();
    expect(host.querySelector('.proposed')?.textContent).toContain('Proposed from the file name');

    await click('Confirm');
    await saved({ ...shown, status: 'confirmed' });
    expect(host.querySelector('.proposed')).toBeNull();

    const seen = host.querySelector<HTMLInputElement>('.seen input');
    if (seen !== null) {
      seen.checked = true;
      seen.dispatchEvent(new Event('change'));
    }
    await click('4 out of 5');
    await saved({ ...shown, rating: 4 });
    await click('4 out of 5');

    expect(worker.callsTo('updateTitle')).toEqual([
      [1, { status: 'confirmed' }],
      [1, { seen: true }],
      [1, { rating: 4 }],
      [1, { rating: null }],
    ]);
    expect(host.querySelectorAll('.star.on')).toHaveLength(4);
  });

  it('adds, changes, moves and removes credits, each time saving them all', async () => {
    await mount();
    const calls = (): unknown => worker.callsTo('setCredits').at(-1);

    field('Add a director').value = ' Owen Brooks ';
    await click('Add this director');
    expect(calls()).toEqual([
      1,
      [vance, arthur, clara, { role: 'director', name: 'Owen Brooks', character: '' }],
    ]);
    expect(field('Add a director').value).toBe('');

    field('Add an actor').value = 'Paul Mercer';
    field('Character of the actor to add').value = 'Leo';
    await click('Add this actor');
    expect(calls()).toEqual([
      1,
      [vance, arthur, clara, { role: 'actor', name: 'Paul Mercer', character: 'Leo' }],
    ]);

    await enter('Character', 'Clara', 1);
    expect(calls()).toEqual([1, [vance, arthur, { ...clara, character: 'Clara' }]]);

    await enter('Actor', 'Claire Moss', 1);
    expect(calls()).toEqual([1, [vance, arthur, { ...clara, name: 'Claire Moss' }]]);

    await click('Move Claire Bennett up');
    expect(calls()).toEqual([1, [vance, clara, arthur]]);

    await click('Remove Martin Vance', 0);
    expect(calls()).toEqual([1, [arthur, clara]]);

    await enter('Actor', '', 0);
    expect(calls()).toEqual([1, [vance, clara]]);
  });

  it('adds no credit without a name, and no actor beyond the cast it keeps', async () => {
    await mount();
    await click('Add this director');
    expect(worker.callsTo('setCredits')).toEqual([]);

    const cast = Array.from({ length: 10 }, (_, index) => ({ ...clara, name: `Actor ${index}` }));
    await saved({ ...shown, credits: cast });

    expect(host.querySelector('[aria-label="Add an actor"]')).toBeNull();
    expect(host.querySelector('.count')?.textContent).toBe('10 of 10');
  });

  it('proposes the people of the catalog as a name is typed', async () => {
    await mount();
    const add = field('Add an actor');

    add.value = 'ben';
    add.dispatchEvent(new Event('input'));
    await render();

    expect(add.getAttribute('list')).toBe('people');
    expect(
      [...host.querySelectorAll<HTMLOptionElement>('#people option')].map((o) => o.value),
    ).toEqual(['Claire Bennett']);
  });

  it('ignores out-of-order person suggestions and clears them on empty input', async () => {
    const first = Promise.withResolvers<readonly string[]>();
    const second = Promise.withResolvers<readonly string[]>();
    worker.respond('suggestPeople', (text) => (text === 'va' ? first.promise : second.promise));
    await mount();
    const add = field('Add an actor');

    add.value = 'va';
    add.dispatchEvent(new Event('input'));
    add.value = 'van';
    add.dispatchEvent(new Event('input'));
    second.resolve(['Martin Vance']);
    await render();
    first.resolve(['Older Match']);
    await render();

    expect(
      [...host.querySelectorAll<HTMLOptionElement>('#people option')].map((o) => o.value),
    ).toEqual(['Martin Vance']);

    const countBeforeClear = worker.callsTo('suggestPeople').length;
    add.value = '   ';
    add.dispatchEvent(new Event('input'));
    await render();

    expect(host.querySelectorAll('#people option')).toHaveLength(0);
    expect(worker.callsTo('suggestPeople')).toHaveLength(countBeforeClear);
  });

  it('lists the files of the film, and says what each is', async () => {
    shown = detail(1, 'Morning Fog', {
      files: [
        {
          file: file(11, 'Morning Fog.mkv', { dir: 'Vance, Martin' }),
          extra: false,
          part: null,
          version: '1080p',
        },
        {
          file: file(12, 'cd2.avi', { state: 'missing', durationMs: null, width: null }),
          extra: false,
          part: 2,
          version: '',
        },
        { file: file(13, 'Trailer.mkv'), extra: true, part: null, version: '' },
      ],
    });
    await mount();

    expect([...host.querySelectorAll('.file-name')].map((each) => each.textContent)).toEqual([
      'Morning Fog.mkv',
      'cd2.avi',
      'Trailer.mkv',
    ]);
    expect(host.querySelector('.file-facts')?.textContent.replace(/\s+/g, ' ').trim()).toBe(
      '1.5 GB · 1:57:00 · 1920 × 800 · Vance, Martin',
    );
    expect(host.querySelectorAll('.file .badge.warning')).toHaveLength(1);
    const kinds = [...host.querySelectorAll<HTMLSelectElement>('.file select')].map((s) => s.value);
    expect(kinds).toEqual(['copy', 'part-2', 'extra']);
    expect(field('What tells this copy from the others').value).toBe('1080p');
    // An extra is no copy: it has no version.
    expect(host.querySelectorAll('.version')).toHaveLength(2);
    expect(field('Open in the system player', 1).disabled).toBe(true);
  });

  it('changes what a file is to the film, opens it and shows it in its folder', async () => {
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
    shown = detail(1, 'Morning Fog', {
      files: [{ file: file(11, 'Morning Fog.mkv'), extra: false, part: null, version: '' }],
    });
    await mount();

    const kind = field('What this file is');
    kind.value = 'part-2';
    kind.dispatchEvent(new Event('change'));
    kind.value = 'extra';
    kind.dispatchEvent(new Event('change'));
    await enter('What tells this copy from the others', 'Criterion');
    await click('Open in the system player');
    await click('Show in Finder');

    expect(worker.callsTo('updateTitleFile')).toEqual([
      [1, 11, { extra: false, part: 2 }],
      [1, 11, { extra: true, part: null }],
      [1, 11, { version: 'Criterion' }],
    ]);
    expect(opened).toEqual([11]);
    expect(revealed).toEqual([11]);
    // The only file of a film is not made a film of its own: it would leave this one empty.
    expect(host.querySelector('[aria-label="Make a film of this file alone"]')).toBeNull();
  });

  it('shows a frame of a file when asked, and says why when none can be taken', async () => {
    const frame = '0123456789abcdef0123456789abcdef.jpg';
    const taking = Promise.withResolvers<string>();
    worker.respond('takeFrame', (id) =>
      id === 11 ? taking.promise : Promise.reject(new Error('Cannot read a frame of this file.')),
    );
    const entry = (id: number, name: string, changes: Partial<FileSummary> = {}): TitleFile => ({
      file: file(id, name, changes),
      extra: false,
      part: null,
      version: '',
    });
    shown = detail(1, 'Morning Fog', {
      files: [
        entry(11, 'Morning Fog.mkv'),
        // A copy of the same content.
        entry(12, 'Morning Fog (copy).mkv'),
        entry(13, 'cd2.avi', { state: 'missing' }),
        entry(14, 'Trailer.mkv', { frame: 'fedcba9876543210fedcba9876543210.jpg' }),
        entry(15, 'Damaged.avi'),
      ],
    });
    await mount();
    const frames = (): (string | null)[] =>
      [...host.querySelectorAll('.file')].map(
        (each) => each.querySelector('img.frame')?.getAttribute('src') ?? null,
      );
    const buttons = () => host.querySelectorAll('[aria-label="Show a frame"]');

    // A frame taken before is shown; a missing file has none to take.
    expect(frames()).toEqual([
      null,
      null,
      null,
      'poster://frame/fedcba9876543210fedcba9876543210.jpg',
      null,
    ]);
    expect(buttons()).toHaveLength(4);
    expect(field('Show a frame', 2).disabled).toBe(true);

    await click('Show a frame');
    expect(field('Show a frame').getAttribute('aria-disabled')).toBe('true');
    // As the worker gives the film next: both files of that content have the frame.
    shown = {
      ...shown,
      files: shown.files.map((each) =>
        each.file.id === 11 || each.file.id === 12
          ? { ...each, file: { ...each.file, frame } }
          : each,
      ),
    };
    taking.resolve(frame);
    await render();

    expect(worker.callsTo('takeFrame')).toEqual([[11]]);
    expect(frames()).toEqual([
      `poster://frame/${frame}`,
      `poster://frame/${frame}`,
      null,
      'poster://frame/fedcba9876543210fedcba9876543210.jpg',
      null,
    ]);
    expect(buttons()).toHaveLength(2);

    await click('Show a frame', 1);
    expect(worker.callsTo('takeFrame')).toEqual([[11], [15]]);
    expect(TestBed.inject(FileActions).error()).toBe('Cannot read a frame of this file.');
    expect(field('Show a frame', 1).disabled).toBe(false);
  });

  it('gives a file to another film that is picked, or makes a film of it', async () => {
    shown = detail(1, 'Morning Fog', {
      files: [
        { file: file(11, 'Morning Fog.mkv'), extra: false, part: null, version: '' },
        { file: file(12, 'Paper Harbor.mkv'), extra: false, part: null, version: '' },
      ],
    });
    await mount();

    await click('Move to another film', 1);
    expect(host.querySelector('dialog h2')?.textContent).toBe(
      'Which film is “Paper Harbor.mkv” a file of?',
    );
    // The film itself is not one of those to pick.
    expect(
      [...host.querySelectorAll('dialog .film .name')].map((each) => each.textContent),
    ).toEqual(['Paper Harbor']);
    host.querySelector<HTMLButtonElement>('dialog .film')?.click();
    await render();
    await click('Make a film of this file alone', 1);

    expect(worker.callsTo('moveFile')).toEqual([
      [12, 1, 5],
      [12, 1, null],
    ]);
    expect(TestBed.inject(FilmsStore).error()).toBeNull();
  });

  it('makes the film one with another that is picked, starting from the films of its name', async () => {
    await mount();

    await click('Same film as another…');
    expect(host.querySelector<HTMLInputElement>('dialog input')?.value).toBe('Morning Fog');
    expect(worker.callsTo('searchTitles').at(-1)).toEqual([
      { query: 'Morning Fog', sort: { field: 'name', direction: 'asc' } },
    ]);
    host.querySelector<HTMLButtonElement>('dialog .film')?.click();
    await render();

    expect(worker.callsTo('mergeTitles')).toEqual([[1, 5]]);
  });

  it('changes nothing when the dialog is left without a film', async () => {
    await mount();

    await click('Same film as another…');
    await click('Cancel');

    expect(worker.callsTo('mergeTitles')).toEqual([]);
  });

  it('takes the film out only once that is confirmed', async () => {
    await mount();

    await click('Remove…');
    expect(host.querySelector('[role="alertdialog"] .ask')?.textContent).toContain(
      'Its files stay listed',
    );
    await click('Cancel');
    expect(worker.callsTo('deleteTitle')).toEqual([]);

    await click('Remove…');
    await click('Remove the film');
    expect(worker.callsTo('deleteTitle')).toEqual([[1]]);
  });

  it('saves the other titles, one per line, and the note', async () => {
    await mount();

    await enter('Original title', 'Gray Harbor');
    await enter('Other titles, one per line', 'Morgennebel\nNebbia del mattino');
    await enter('Note', 'Best picture');

    expect(worker.callsTo('updateTitle')).toEqual([
      [1, { originalName: 'Gray Harbor' }],
      [1, { otherNames: ['Morgennebel', 'Nebbia del mattino'] }],
      [1, { note: 'Best picture' }],
    ]);
  });

  it('offers to look the film up, and opens the dialog that does', async () => {
    await mount();
    expect(host.querySelector('.poster')).toBeNull();
    expect(host.querySelector('.lookup a')).toBeNull();

    await click('Look up on TMDb…');

    expect(host.querySelector('app-title-lookup dialog')?.hasAttribute('open')).toBe(true);
    expect(worker.callsTo('findMatches')).toEqual([[1, { name: 'Morning Fog', year: 1988 }]]);
  });

  it('shows the poster of a film that was looked up, and links to its pages', async () => {
    shown = detail(1, 'Morning Fog', {
      tmdbId: 4120,
      imdbId: 'tt0104120',
      runtimeMin: 98,
      poster: '1.jpg',
      lookedUpAt: new Date(2026, 10, 30, 12).getTime(),
    });
    await mount();

    expect(host.querySelector<HTMLImageElement>('.poster')?.getAttribute('src')).toBe(
      `poster://film/1.jpg?v=${shown.lookedUpAt}`,
    );
    expect(
      [...host.querySelectorAll<HTMLAnchorElement>('.lookup a')].map((link) => [
        link.textContent,
        link.href,
        link.target,
      ]),
    ).toEqual([
      ['TMDb', 'https://www.themoviedb.org/movie/4120', '_blank'],
      ['IMDb', 'https://www.imdb.com/title/tt0104120/', '_blank'],
    ]);
    expect(textOf(host.querySelector('.looked-up'))).toBe('98 min · looked up 2026-11-30');
    expect(textOf(host.querySelector('.lookup button'))).toBe('Look up again…');
  });

  it('says why a lookup of many films left the film to look up by hand', async () => {
    shown = detail(1, 'The Crossing', { year: 1992, lookupMiss: 'several' });
    await mount();

    expect(textOf(host.querySelector('.miss'))).toBe(
      'Left to look up by hand: TMDb has several films by this title in this year.',
    );
    expect(textOf(host.querySelector('.state'))).toContain('Proposed from the file name');
  });

  it('says that a film found by a lookup of many is yet to be confirmed', async () => {
    shown = detail(1, 'Iron Tide', {
      year: 1984,
      tmdbId: 3480,
      lookedUpAt: new Date(2026, 11, 5, 10).getTime(),
    });
    await mount();

    expect(textOf(host.querySelector('.state'))).toContain('Found on TMDb by its title and year');
    expect(host.querySelector('.miss')).toBeNull();
  });

  it('says in the store why a change was refused', async () => {
    worker.respond('updateTitle', () =>
      Promise.reject(new Error('This film is no longer in the catalog.')),
    );
    await mount();

    await enter('Note', 'x');

    expect(TestBed.inject(FilmsStore).error()).toBe('This film is no longer in the catalog.');
  });

  it('keeps focus inside the detail pane when removing a credit or canceling removal', async () => {
    shown = detail(1, 'Iron Tide', {
      credits: [{ role: 'director', name: 'Nora Halvorsen', character: '' }],
    });
    await mount();

    await click('Remove Nora Halvorsen');
    expect(document.activeElement).toBe(field('Add a director'));

    await click('Remove…');
    const dialog = host.querySelector<HTMLElement>('[role="alertdialog"]');
    expect(
      textOf(document.getElementById(dialog?.getAttribute('aria-labelledby') ?? '')),
    ).toContain('Take this film out of the catalog?');
    expect(document.activeElement).toBe(button('Cancel'));

    const escape = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    button('Cancel').dispatchEvent(escape);
    await render();
    expect(escape.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(button('Remove…'));

    await click('Remove…');
    await click('Cancel');
    expect(document.activeElement).toBe(button('Remove…'));
  });
});
