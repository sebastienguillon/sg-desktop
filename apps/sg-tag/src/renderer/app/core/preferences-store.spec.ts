import { ApplicationRef } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import type { Settings } from '@shared/model';
import { DEFAULT_SETTINGS } from '@shared/model';
import { FakeWorkerClient, settle } from '../testing/fake-worker-client';
import { PreferencesStore } from './preferences-store';
import { WorkerClient } from './worker-client';

const stored: Settings = {
  ...DEFAULT_SETTINGS,
  tileSize: 240,
  sort: { field: 'name', direction: 'asc' },
  sidebarWidth: 420,
};

describe('PreferencesStore', () => {
  let worker: FakeWorkerClient;
  let store: PreferencesStore;
  let appRef: ApplicationRef;

  const setup = (): void => {
    TestBed.resetTestingModule();
    worker = new FakeWorkerClient();
    TestBed.configureTestingModule({ providers: [{ provide: WorkerClient, useValue: worker }] });
    store = TestBed.inject(PreferencesStore);
    appRef = TestBed.inject(ApplicationRef);
  };

  beforeEach(() => {
    vi.useFakeTimers();
    setup();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('loads stored preferences without writing them back', async () => {
    worker.respond('getSettings', () => stored);

    await store.load();
    appRef.tick();
    vi.advanceTimersByTime(1_000);

    expect(store.tileSize()).toBe(240);
    expect(store.sort()).toEqual({ field: 'name', direction: 'asc' });
    expect(store.sidebarWidth()).toBe(420);
    expect(worker.callsTo('updateSettings')).toEqual([]);
  });

  it('does not overwrite stored preferences when loading times out, and applies them when they arrive late', async () => {
    const pending = Promise.withResolvers<Settings>();
    worker.respond('getSettings', () => pending.promise);

    const loading = store.load();
    vi.advanceTimersByTime(2_000);
    await loading;
    appRef.tick();
    vi.advanceTimersByTime(1_000);

    expect(store.tileSize()).toBe(DEFAULT_SETTINGS.tileSize);
    expect(worker.callsTo('updateSettings')).toEqual([]);

    pending.resolve(stored);
    await settle();
    appRef.tick();
    vi.advanceTimersByTime(1_000);

    expect(store.tileSize()).toBe(240);
    expect(store.sort()).toEqual({ field: 'name', direction: 'asc' });
    expect(store.sidebarWidth()).toBe(420);
    expect(worker.callsTo('updateSettings')).toEqual([]);
  });

  it('keeps an edited field during a slow load and persists only that field', async () => {
    const pending = Promise.withResolvers<Settings>();
    worker.respond('getSettings', () => pending.promise);
    worker.respond('updateSettings', () => stored);

    const loading = store.load();
    vi.advanceTimersByTime(2_000);
    await loading;

    store.tileSize.set(260);
    appRef.tick();
    vi.advanceTimersByTime(400);
    await settle();

    expect(worker.callsTo('updateSettings')).toEqual([[{ tileSize: 260 }]]);

    pending.resolve(stored);
    await settle();
    appRef.tick();
    vi.advanceTimersByTime(1_000);

    expect(store.tileSize()).toBe(260);
    expect(store.sort()).toEqual({ field: 'name', direction: 'asc' });
    expect(store.sidebarWidth()).toBe(420);
    expect(worker.callsTo('updateSettings')).toEqual([[{ tileSize: 260 }]]);
  });

  it('keeps defaults without writing them when loading fails', async () => {
    worker.respond('getSettings', () => Promise.reject(new Error('Database locked')));

    await store.load();
    appRef.tick();
    vi.advanceTimersByTime(1_000);

    expect(store.tileSize()).toBe(DEFAULT_SETTINGS.tileSize);
    expect(store.sort()).toEqual(DEFAULT_SETTINGS.sort);
    expect(store.sidebarWidth()).toBe(DEFAULT_SETTINGS.sidebarWidth);
    expect(worker.callsTo('updateSettings')).toEqual([]);
  });

  it('debounces rapid changes and sends only the changed fields', async () => {
    worker.respond('getSettings', () => stored);
    worker.respond('updateSettings', () => stored);

    await store.load();
    appRef.tick();

    store.tileSize.set(200);
    appRef.tick();
    vi.advanceTimersByTime(300);
    store.tileSize.set(280);
    appRef.tick();
    vi.advanceTimersByTime(399);
    expect(worker.callsTo('updateSettings')).toEqual([]);

    vi.advanceTimersByTime(1);
    await settle();
    expect(worker.callsTo('updateSettings')).toEqual([[{ tileSize: 280 }]]);

    store.sidebarWidth.set(360);
    appRef.tick();
    vi.advanceTimersByTime(400);
    await settle();
    expect(worker.callsTo('updateSettings')).toEqual([
      [{ tileSize: 280 }],
      [{ sidebarWidth: 360 }],
    ]);
  });

  it('does not mark a field as persisted when updateSettings fails', async () => {
    worker.respond('getSettings', () => stored);
    let fail = true;
    worker.respond('updateSettings', () =>
      fail ? Promise.reject(new Error('Disk full')) : stored,
    );

    await store.load();
    appRef.tick();

    store.tileSize.set(280);
    appRef.tick();
    vi.advanceTimersByTime(400);
    await settle();
    expect(worker.callsTo('updateSettings')).toEqual([[{ tileSize: 280 }]]);

    // A later change still includes tileSize because the previous write failed.
    fail = false;
    store.sidebarWidth.set(360);
    appRef.tick();
    vi.advanceTimersByTime(400);
    await settle();
    expect(worker.callsTo('updateSettings')).toEqual([
      [{ tileSize: 280 }],
      [{ tileSize: 280, sidebarWidth: 360 }],
    ]);
  });
});
