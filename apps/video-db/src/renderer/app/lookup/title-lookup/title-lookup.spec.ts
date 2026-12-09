import type { ComponentFixture } from '@angular/core/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import type { LookupCandidate } from '@shared/model';
import { DESKTOP } from '../../core/desktop';
import { WorkerClient } from '../../core/worker-client';
import { FakeWorkerClient, fakeDesktop, settle } from '../../testing/fake-worker-client';
import { detail, status, stubLayout, textOf } from '../../testing/fixtures';
import { TitleLookup } from './title-lookup';

const candidate = (changes: Partial<LookupCandidate> = {}): LookupCandidate => ({
  tmdbId: 4120,
  title: 'Morning Fog',
  originalTitle: 'Morning Fog',
  year: 1988,
  overview: 'A quiet ferryman meets a painter while waiting out a storm.',
  poster: 'data:image/jpeg;base64,AAAA',
  ...changes,
});

describe('TitleLookup', () => {
  let fixture: ComponentFixture<TitleLookup>;
  let host: HTMLElement;
  let worker: FakeWorkerClient;
  let found: LookupCandidate[];

  const render = async (): Promise<void> => {
    for (let round = 0; round < 2; round++) {
      await settle();
      await fixture.whenStable();
    }
  };
  /** Mounts the dialog, with or without a key for TMDb, and opens it on a film. */
  const open = async (ready = true, name = 'Morning Fog', year: number | null = 1988) => {
    worker.respond('getStatus', () => status({ lookupReady: ready }));
    fixture = TestBed.createComponent(TitleLookup);
    host = fixture.nativeElement as HTMLElement;
    await render();
    fixture.componentInstance.open(detail(1, name, { year }));
    await render();
  };
  const text = (selector: string): string => textOf(host.querySelector(selector));
  const click = async (label: string): Promise<void> => {
    const button = [...host.querySelectorAll('button')].find(
      (each) => each.textContent.trim() === label || each.getAttribute('aria-label') === label,
    );
    if (button === undefined) {
      throw new Error(`No button "${label}"`);
    }
    button.click();
    await render();
  };
  const type = (label: string, value: string): void => {
    const field = host.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`);
    if (field === null) {
      throw new Error(`No field "${label}"`);
    }
    field.value = value;
    field.dispatchEvent(new Event('input'));
  };

  beforeAll(() => {
    stubLayout();
  });

  afterAll(() => {
    vi.unstubAllGlobals();
  });

  beforeEach(() => {
    found = [candidate()];
    worker = new FakeWorkerClient();
    worker.respond('findMatches', () => found);
    worker.respond('applyMatch', () => undefined);
    TestBed.configureTestingModule({
      providers: [
        provideRouter([{ path: '**', component: TitleLookup }]),
        { provide: WorkerClient, useValue: worker },
        { provide: DESKTOP, useValue: fakeDesktop },
      ],
    });
  });

  it('asks for nothing until it is opened, then searches by the name and year of the film', async () => {
    worker.respond('getStatus', () => status({ lookupReady: true }));
    fixture = TestBed.createComponent(TitleLookup);
    await render();
    expect(worker.callsTo('findMatches')).toEqual([]);

    await open();

    expect(worker.callsTo('findMatches')).toEqual([[1, { name: 'Morning Fog', year: 1988 }]]);
    expect(text('h2')).toBe('Look “Morning Fog” up on TMDb');
    expect(text('.sent')).toBe('This title and this year are all that is sent to TMDb.');
  });

  it('shows what TMDb proposes: title, year, original title, summary and poster', async () => {
    found = [
      candidate({ tmdbId: 1, title: 'Silver Nights', originalTitle: "Les Nuits d'argent" }),
      candidate({
        tmdbId: 2,
        title: 'Morning',
        originalTitle: 'Morning',
        year: null,
        poster: null,
        overview: '',
      }),
    ];
    await open();

    expect([...host.querySelectorAll('.candidate .about')].map(textOf)).toEqual([
      "Silver Nights 1988 Les Nuits d'argent A quiet ferryman meets a painter while waiting out a storm.",
      'Morning',
    ]);
    expect(host.querySelectorAll('img.poster')).toHaveLength(1);
    expect(host.querySelector<HTMLImageElement>('img.poster')?.src).toBe(
      'data:image/jpeg;base64,AAAA',
    );
  });

  it('gives the film what the chosen one has, and closes', async () => {
    await open();

    await click('It is Morning Fog');

    expect(worker.callsTo('applyMatch')).toEqual([[1, 4120, false]]);
    expect(host.querySelector('dialog')?.hasAttribute('open')).toBe(false);
  });

  it('offers to rename the film when TMDb calls it otherwise, and only then', async () => {
    await open();
    expect(host.querySelector('[aria-label="It is Morning Fog, and call it so"]')).toBeNull();

    found = [candidate({ title: 'Morning Fog' })];
    await open(true, 'morning fog (my copy)');
    await click('It is Morning Fog, and call it so');

    expect(worker.callsTo('applyMatch')).toEqual([[1, 4120, true]]);
  });

  it('searches again by what is typed, without a year that is none', async () => {
    await open();

    type('Title to look up', '  Mornin Fog ');
    type('Year to look up', 'soon');
    await click('Search');

    expect(worker.callsTo('findMatches').at(-1)).toEqual([1, { name: 'Mornin Fog', year: null }]);

    type('Title to look up', '   ');
    await click('Search');
    expect(worker.callsTo('findMatches')).toHaveLength(2);
  });

  it('says so when TMDb has no such film', async () => {
    found = [];
    await open();

    expect(text('li.none')).toBe(
      'TMDb has no film called that. Try another spelling, or without the year.',
    );
  });

  it('says why a search or a choice failed, and stays open', async () => {
    worker.respond('findMatches', () =>
      Promise.reject(new Error('Cannot reach TMDb. Check the connection.')),
    );
    await open();
    expect(text('.error-text')).toBe('Cannot reach TMDb. Check the connection.');

    worker.respond('findMatches', () => found);
    worker.respond('applyMatch', () => Promise.reject(new Error('TMDb does not have this film.')));
    await click('Search');
    await click('It is Morning Fog');

    expect(text('.error-text')).toBe('TMDb does not have this film.');
    expect(host.querySelector('dialog')?.hasAttribute('open')).toBe(true);
  });

  it('asks for a key first when there is none, and searches nothing', async () => {
    await open(false);

    expect(textOf(host.querySelector('dialog'))).toContain('needs a key for TMDb');
    expect(host.querySelector('dialog a')?.getAttribute('href')).toBe('/settings');
    expect(worker.callsTo('findMatches')).toEqual([]);
  });

  it('looks a show up, and says what then becomes of its episodes', async () => {
    worker.respond('getStatus', () => status({ lookupReady: true }));
    found = [candidate({ tmdbId: 5200, title: 'Harbor Street', year: 1991 })];
    fixture = TestBed.createComponent(TitleLookup);
    host = fixture.nativeElement as HTMLElement;
    await render();
    fixture.componentInstance.open({ id: 7, name: 'Harbor Street', year: null }, 'show');
    await render();

    expect(worker.callsTo('findMatches')).toEqual([[7, { name: 'Harbor Street', year: null }]]);
    expect(text('.sent')).toBe(
      'This title and this year are all that is sent to TMDb. The show chosen is then read with all of its seasons, whichever you have, and its episodes take their titles from TMDb, but for those you typed.',
    );
    expect(host.querySelector('ul')?.getAttribute('aria-label')).toBe('Shows that TMDb proposes');

    const applied = Promise.withResolvers<undefined>();
    worker.respond('applyMatch', () => applied.promise);
    await click('It is Harbor Street');
    expect(text('.applying')).toBe('Reading what TMDb has of it…');
    applied.resolve(undefined);
    await render();

    expect(worker.callsTo('applyMatch')).toEqual([[7, 5200, false]]);
    expect(host.querySelector('dialog')?.hasAttribute('open')).toBe(false);

    found = [];
    fixture.componentInstance.open({ id: 7, name: 'Harbor Street', year: null }, 'show');
    await render();
    expect(text('li.none')).toBe(
      'TMDb has no show called that. Try another spelling, or without the year.',
    );
  });

  it('shows nothing of a search whose answer comes after the dialog was closed', async () => {
    const answer = Promise.withResolvers<LookupCandidate[]>();
    worker.respond('findMatches', () => answer.promise);
    await open();
    expect(text('li.none')).toBe('Searching…');

    await click('Cancel');
    answer.resolve([candidate()]);
    await render();
    worker.respond('findMatches', () => []);
    fixture.componentInstance.open(detail(2, 'Cold Harbor', { year: 1996 }));
    await render();

    expect(host.querySelectorAll('.candidate')).toHaveLength(0);
    expect(text('h2')).toBe('Look “Cold Harbor” up on TMDb');
  });

  it('ignores a stale applyMatch completion after closing and reopening, and handles reopening while open', async () => {
    const applied = Promise.withResolvers<undefined>();
    worker.respond('applyMatch', () => applied.promise);
    await open();

    await click('It is Morning Fog');
    await click('Cancel');

    worker.respond('findMatches', () => []);
    fixture.componentInstance.open(detail(2, 'Cold Harbor', { year: 1996 }));
    // Calling open while already open does not throw InvalidStateError.
    fixture.componentInstance.open(detail(3, 'Glass City', { year: 1986 }));
    await render();

    applied.resolve(undefined);
    await render();

    expect(host.querySelector('dialog')?.hasAttribute('open')).toBe(true);
    expect(text('h2')).toBe('Look “Glass City” up on TMDb');
  });
});
