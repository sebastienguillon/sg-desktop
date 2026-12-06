import type { ComponentFixture } from '@angular/core/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import type { PersonDetail, PersonSummary } from '@shared/model';
import { DEFAULT_SETTINGS } from '@shared/model';
import { DESKTOP } from '../core/desktop';
import { FilmsStore } from '../core/films-store';
import { PeopleStore } from '../core/people-store';
import { SeriesStore } from '../core/series-store';
import { WorkerClient } from '../core/worker-client';
import { FakeWorkerClient, fakeDesktop, settle } from '../testing/fake-worker-client';
import { status, stubLayout, textOf } from '../testing/fixtures';
import { PeoplePage } from './people-page';

const personRow = (
  id: number,
  name: string,
  changes: Partial<PersonSummary> = {},
): PersonSummary => ({
  id,
  name,
  otherNames: [],
  directed: 0,
  played: 0,
  shows: 0,
  lookedUp: false,
  ...changes,
});

describe('PeoplePage', () => {
  let fixture: ComponentFixture<PeoplePage>;
  let host: HTMLElement;
  let worker: FakeWorkerClient;
  let people: PersonSummary[];
  let details: PersonDetail[];

  /** Twice: what the page asks the worker when it is first drawn is drawn in turn. */
  const render = async (): Promise<void> => {
    for (let round = 0; round < 2; round++) {
      await settle();
      await fixture.whenStable();
    }
  };
  const mount = async (): Promise<void> => {
    fixture = TestBed.createComponent(PeoplePage);
    host = fixture.nativeElement as HTMLElement;
    await render();
  };
  const text = (selector: string): string => textOf(host.querySelector(selector));
  const texts = (selector: string): string[] => [...host.querySelectorAll(selector)].map(textOf);
  const click = async (label: string, scope = ''): Promise<void> => {
    const found = [...host.querySelectorAll<HTMLButtonElement>(`${scope} button`)].find(
      (candidate) => textOf(candidate) === label || candidate.getAttribute('aria-label') === label,
    );
    if (found === undefined) {
      throw new Error(`No button "${label}"`);
    }
    found.click();
    await render();
  };
  /** Types in a field, then leaves it: what is typed is saved then. */
  const change = async (selector: string, value: string): Promise<void> => {
    const field = host.querySelector<HTMLInputElement | HTMLTextAreaElement>(selector);
    if (field === null) {
      throw new Error(`No field ${selector}`);
    }
    field.value = value;
    field.dispatchEvent(new Event('change'));
    await render();
  };
  /** Loads the rows and puts the keyboard on row `index`. */
  const focus = async (index: number): Promise<void> => {
    const { list } = TestBed.inject(PeopleStore);
    list.ensureLoaded(people.map((each) => each.id));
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
    people = [
      personRow(1, 'Claire Bennett', { played: 2, lookedUp: true }),
      personRow(2, 'Martin Vance', {
        otherNames: ['Vance, Martin'],
        directed: 2,
        played: 1,
        shows: 1,
      }),
      personRow(3, 'M. Vance', { directed: 1 }),
    ];
    details = [
      {
        ...personRow(2, 'Martin Vance', {
          otherNames: ['Vance, Martin'],
          directed: 2,
          played: 1,
          shows: 1,
        }),
        credits: [
          {
            titleId: 11,
            kind: 'film',
            name: 'Morning Fog',
            year: 1988,
            role: 'director',
            character: '',
          },
          {
            titleId: 11,
            kind: 'film',
            name: 'Morning Fog',
            year: 1988,
            role: 'actor',
            character: 'Arthur Bell',
          },
          {
            titleId: 12,
            kind: 'film',
            name: 'Paper Harbor',
            year: 1991,
            role: 'director',
            character: '',
          },
          {
            titleId: 21,
            kind: 'show',
            name: 'Six Short Days',
            year: 2017,
            role: 'director',
            character: '',
          },
        ],
      },
    ];
    worker = new FakeWorkerClient();
    worker.respond('getStatus', () => status());
    worker.respond('getSettings', () => DEFAULT_SETTINGS);
    worker.respond('searchPeople', (query) => {
      const words = query.toLowerCase();
      return {
        ids: Int32Array.from(
          people
            .filter((each) =>
              `${each.name} ${each.otherNames.join(' ')}`.toLowerCase().includes(words),
            )
            .map((each) => each.id),
        ),
        elapsedMs: 1,
      };
    });
    worker.respond('getPeople', (ids) => people.filter((each) => ids.includes(each.id)));
    worker.respond('getPerson', (id) => details.find((each) => each.id === id) ?? null);
    worker.respond('updatePerson', () => undefined);
    worker.respond('mergePeople', () => undefined);
    TestBed.configureTestingModule({
      providers: [
        provideRouter([{ path: '**', component: PeoplePage }]),
        { provide: WorkerClient, useValue: worker },
        { provide: DESKTOP, useValue: fakeDesktop },
      ],
    });
  });

  it('lists the people with what they are credited in, and searches them by any spelling', async () => {
    await mount();
    await focus(0);

    expect(texts('app-person-list .row')).toEqual([
      'Claire Bennett 2',
      'Martin Vance Vance, Martin 2 1 1',
      'M. Vance 1',
    ]);
    expect(text('app-status-bar')).toContain('3 people');

    TestBed.inject(PeopleStore).query.set('vance, m');
    await render();

    expect(worker.callsTo('searchPeople').at(-1)).toEqual(['vance, m']);
    expect(text('app-status-bar')).toContain('1 person');
  });

  it('says so when nobody is credited yet, or nobody matches', async () => {
    people = [];
    await mount();
    expect(text('.empty h2')).toBe('No people yet');

    TestBed.inject(PeopleStore).query.set('nobody');
    await render();
    expect(text('.empty h2')).toBe('Nobody matches “nobody”');
  });

  it('shows the person the keyboard is on, with the films and shows they are credited in', async () => {
    await mount();
    await focus(1);

    expect(host.querySelector<HTMLInputElement>('app-person-detail .title')?.value).toBe(
      'Martin Vance',
    );
    expect(text('app-person-detail .state')).toBe('2 films directed · in 1 film · 1 show');
    expect(
      host.querySelector<HTMLTextAreaElement>('[aria-label="Other spellings, one per line"]')
        ?.value,
    ).toBe('Vance, Martin');
    expect(texts('app-person-detail section h3')).toEqual([
      'Other spellings',
      'Films directed 2',
      'Films played in 1',
      'Shows created 1',
    ]);
    expect(texts('app-person-detail .credited-title')).toEqual([
      'Morning Fog 1988',
      'Paper Harbor 1991',
      'Morning Fog as Arthur Bell 1988',
      'Six Short Days 2017',
    ]);
  });

  it('renames a person, and gives them other spellings', async () => {
    await mount();
    await focus(1);

    await change('app-person-detail .title', '  ');
    expect(host.querySelector<HTMLInputElement>('app-person-detail .title')?.value).toBe(
      'Martin Vance',
    );
    await change('app-person-detail .title', 'Martin Vance ');
    await change('app-person-detail .title', 'Martin Oliver Vance');
    await change('[aria-label="Other spellings, one per line"]', 'Vance, Martin\nMartin Oliver');

    expect(worker.callsTo('updatePerson')).toEqual([
      [2, { name: 'Martin Oliver Vance' }],
      [2, { otherNames: ['Vance, Martin', 'Martin Oliver'] }],
    ]);
  });

  it('goes to the film or the show of a credit', async () => {
    const films = vi.spyOn(TestBed.inject(FilmsStore), 'show');
    const shows = vi.spyOn(TestBed.inject(SeriesStore), 'show');
    const router = TestBed.inject(Router);
    await mount();
    await focus(1);

    await click('Paper Harbor 1991', 'app-person-detail');
    expect(films).toHaveBeenCalledWith(12);
    expect(router.url).toBe('/');

    await router.navigateByUrl('/people');
    await render();
    await focus(1);
    host.querySelectorAll<HTMLButtonElement>('app-person-detail .credited-title')[3]?.click();
    await render();
    expect(shows).toHaveBeenCalledWith(21);
    expect(router.url).toBe('/series');
  });

  it('makes the person one with another that is picked, who keeps their name', async () => {
    await mount();
    await focus(1);

    await click('Same person as another…', 'app-person-detail');

    const dialog = host.querySelector('app-person-picker dialog');
    expect(textOf(dialog?.querySelector('h2') ?? null)).toBe(
      'Which person is “Martin Vance” the same as?',
    );
    // The person themselves is not one to pick.
    expect(texts('app-person-picker .film .name')).toEqual(['Claire Bennett', 'M. Vance']);
    expect(texts('app-person-picker .film .facts')).toEqual(['in 2 films', '1 film directed']);

    host.querySelectorAll<HTMLButtonElement>('app-person-picker .film')[1]?.click();
    await render();

    expect(worker.callsTo('mergePeople')).toEqual([[2, 3]]);
  });
});
