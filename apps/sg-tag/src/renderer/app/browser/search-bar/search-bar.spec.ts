import { TestBed } from '@angular/core/testing';
import { DESKTOP } from '../../core/desktop';
import { WorkerClient } from '../../core/worker-client';
import { FakeWorkerClient, fakeDesktop, settle } from '../../testing/fake-worker-client';
import { SearchBar } from './search-bar';

describe('SearchBar', () => {
  it('explains how tags are searched: below, by alias, itself only, and look-alike names', async () => {
    const worker = new FakeWorkerClient();
    worker.respond('search', () => ({ ids: new Int32Array(0), elapsedMs: 0 }));
    TestBed.configureTestingModule({
      providers: [
        { provide: WorkerClient, useValue: worker },
        { provide: DESKTOP, useValue: fakeDesktop },
      ],
    });
    const fixture = TestBed.createComponent(SearchBar);
    await settle();
    await fixture.whenStable();
    const help = fixture.nativeElement as HTMLElement;
    const entries = new Map(
      [...help.querySelectorAll('#search-help dt')].map((term) => [
        term.textContent.trim(),
        term.nextElementSibling?.textContent.replace(/\s+/g, ' ').trim(),
      ]),
    );

    expect(entries.get('beach')).toBe(
      'names, folders or tags containing “beach” (a tag by its name or an alias, with the tags below it)',
    );
    expect(entries.get('tag:France')).toBe(
      'tagged France or a tag below it, by its name or an alias; ignores case and accents',
    );
    expect(entries.get('tag:=France')).toBe('tagged France itself only');
    expect(entries.get('tag:"Paris (Texas)"')).toBe(
      'quoted when it holds spaces; two tags cannot share a name, so tell look-alikes apart this way',
    );
    expect(entries.get('person:Ana')).toBe(
      'tags of a type (date:, person:, place:), with the tags below them; use := for the tag itself only',
    );
    expect(entries.get('date:2000')).toBe(
      'dates in 2000 (2000, 2000-01, 2000-12-31); also date:=2000, date:2000..2005, date:>=2000, date:<2000-06',
    );

    worker.respond('listTagTypes', () => [
      {
        id: 4,
        key: 'camera',
        name: 'Camera',
        icon: 'film' as const,
        kind: 'text' as const,
        tagCount: 0,
      },
      {
        id: 1,
        key: 'date',
        name: 'Date',
        icon: 'calendar' as const,
        kind: 'date' as const,
        tagCount: 0,
      },
      {
        id: 2,
        key: 'person',
        name: 'Person',
        icon: 'user' as const,
        kind: 'text' as const,
        tagCount: 0,
      },
      {
        id: 3,
        key: 'place',
        name: 'Place',
        icon: 'map-pin' as const,
        kind: 'text' as const,
        tagCount: 0,
      },
    ]);
    worker.emit('tagsChanged', null);
    await settle();
    await fixture.whenStable();
    const updated = [...help.querySelectorAll('#search-help dt')].find(
      (term) => term.textContent.trim() === 'person:Ana',
    )?.nextElementSibling;
    expect(updated?.textContent.replace(/\s+/g, ' ').trim()).toBe(
      'tags of a type (camera:, date:, person:, place:), with the tags below them; use := for the tag itself only',
    );
  });
});
