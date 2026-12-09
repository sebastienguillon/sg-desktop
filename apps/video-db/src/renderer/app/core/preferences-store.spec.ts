import { TestBed } from '@angular/core/testing';
import type { Settings } from '@shared/model';
import { DEFAULT_SETTINGS } from '@shared/model';
import { FakeWorkerClient } from '../testing/fake-worker-client';
import { PreferencesStore } from './preferences-store';
import { WorkerClient } from './worker-client';

describe('PreferencesStore', () => {
  let worker: FakeWorkerClient;

  const setup = (): PreferencesStore => {
    worker = new FakeWorkerClient();
    worker.respond('updateSettings', (patch) => ({ ...DEFAULT_SETTINGS, ...patch }));
    TestBed.configureTestingModule({
      providers: [{ provide: WorkerClient, useValue: worker }],
    });
    return TestBed.inject(PreferencesStore);
  };

  afterEach(() => {
    vi.useRealTimers();
  });

  it('loads stored preferences without writing them back to the worker', async () => {
    vi.useFakeTimers();
    const store = setup();
    const stored: Settings = {
      sort: { field: 'size', direction: 'desc' },
      titleSort: { field: 'year', direction: 'desc' },
      titleView: 'grid',
      lookupLanguage: 'fr-FR',
      checkAtLaunch: false,
    };
    worker.respond('getSettings', () => stored);

    await store.load();
    TestBed.tick();
    await vi.advanceTimersByTimeAsync(1_000);

    expect(store.sort()).toEqual(stored.sort);
    expect(store.titleSort()).toEqual(stored.titleSort);
    expect(store.titleView()).toBe('grid');
    expect(store.lookupLanguage()).toBe('fr-FR');
    expect(store.checkAtLaunch()).toBe(false);
    expect(worker.callsTo('updateSettings')).toEqual([]);
  });

  it('does not overwrite saved preferences with defaults when startup load times out', async () => {
    vi.useFakeTimers();
    const store = setup();
    const deferred = Promise.withResolvers<Settings>();
    worker.respond('getSettings', () => deferred.promise);

    const loading = store.load();
    await vi.advanceTimersByTimeAsync(2_000);
    await loading;
    TestBed.tick();
    await vi.advanceTimersByTimeAsync(1_000);

    expect(worker.callsTo('updateSettings')).toEqual([]);

    // A user edit before the slow response arrives is preserved and persisted alone.
    store.titleView.set('grid');
    TestBed.tick();

    deferred.resolve({
      ...DEFAULT_SETTINGS,
      titleView: 'details',
      lookupLanguage: 'de-DE',
      checkAtLaunch: false,
    });
    await Promise.resolve();
    await Promise.resolve();
    TestBed.tick();
    await vi.advanceTimersByTimeAsync(500);

    expect(store.titleView()).toBe('grid');
    expect(store.lookupLanguage()).toBe('de-DE');
    expect(store.checkAtLaunch()).toBe(false);
    expect(worker.callsTo('updateSettings')).toEqual([[{ titleView: 'grid' }]]);
  });

  it('keeps defaults without writing them when loading fails', async () => {
    vi.useFakeTimers();
    const store = setup();
    worker.respond('getSettings', () => Promise.reject(new Error('Database locked')));

    await store.load();
    TestBed.tick();
    await vi.advanceTimersByTimeAsync(1_000);

    expect(store.titleView()).toBe(DEFAULT_SETTINGS.titleView);
    expect(worker.callsTo('updateSettings')).toEqual([]);
  });
});
