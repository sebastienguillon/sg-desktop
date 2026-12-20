import { TestBed } from '@angular/core/testing';
import type { DesktopBridge } from '@shared/desktop-api';
import type { FileSummary, SearchRequest, SearchResult } from '@shared/model';
import { FakeWorkerClient, fakeDesktop, settle } from '../testing/fake-worker-client';
import { DESKTOP } from './desktop';
import { LibraryStore } from './library-store';
import { WorkerClient } from './worker-client';

function summary(id: number, name = `file-${id}.jpg`): FileSummary {
  return {
    id,
    name,
    kind: 'image',
    format: 'JPG',
    size: 1_000,
    mtimeMs: 1,
    width: null,
    height: null,
    durationMs: null,
    offline: false,
    favorite: false,
  };
}

function setup(desktop: DesktopBridge = fakeDesktop): {
  store: LibraryStore;
  worker: FakeWorkerClient;
} {
  const worker = new FakeWorkerClient();
  TestBed.configureTestingModule({
    providers: [
      { provide: WorkerClient, useValue: worker },
      { provide: DESKTOP, useValue: desktop },
    ],
  });
  return { store: TestBed.inject(LibraryStore), worker };
}

const result = (...ids: number[]): SearchResult => ({ ids: Int32Array.from(ids), elapsedMs: 1 });

describe('LibraryStore', () => {
  it('keeps one search in flight and skips results that are already stale', async () => {
    const { store, worker } = setup();
    const pending: { request: SearchRequest; resolve: (result: SearchResult) => void }[] = [];
    worker.respond(
      'search',
      (request) => new Promise((resolve) => pending.push({ request, resolve })),
    );

    TestBed.tick();
    await settle();
    expect(pending.map((call) => call.request.query)).toEqual(['']);

    store.query.set('b');
    TestBed.tick();
    store.query.set('be');
    TestBed.tick();
    store.query.set('bea');
    TestBed.tick();
    await settle();
    expect(pending).toHaveLength(1);

    pending[0]?.resolve(result(1, 2, 3));
    await settle();
    // The result for '' arrived while 'bea' was waiting: it is never shown.
    expect(Array.from(store.ids())).toEqual([]);
    expect(pending.map((call) => call.request.query)).toEqual(['', 'bea']);

    pending[1]?.resolve(result(2));
    await settle();
    expect(Array.from(store.ids())).toEqual([2]);
  });

  it('selects single items, toggles, ranges from the anchor, and prunes on new results', async () => {
    const { store, worker } = setup();
    let ids = [10, 11, 12, 13, 14];
    worker.respond('search', () => result(...ids));
    TestBed.tick();
    await settle();

    store.select(1, 'replace');
    store.select(3, 'range');
    expect([...store.selection()]).toEqual([11, 12, 13]);
    store.select(4, 'toggle');
    store.select(2, 'toggle');
    expect([...store.selection()].sort((a, b) => a - b)).toEqual([11, 13, 14]);

    ids = [13, 99];
    store.query.set('x');
    TestBed.tick();
    await settle();
    expect([...store.selection()]).toEqual([13]);
  });

  it('searches again when tags are renamed or linked, if the query compares names of tags', async () => {
    const { store, worker } = setup();
    let ids = [1, 2];
    worker.respond('search', () => result(...ids));
    TestBed.tick();
    await settle();
    store.select(0, 'replace');
    const queries = (): unknown[] =>
      worker.callsTo('search').map(([request]) => (request as SearchRequest).query);
    const changeTags = async (query: string): Promise<void> => {
      store.query.set(query);
      TestBed.tick();
      await settle();
      worker.emit('tagDefinitionsChanged', null);
      await settle();
    };

    // France was added above Paris: the files tagged Paris are found by `tag:France` now.
    ids = [1, 2, 3];
    await changeTags('tag:France');
    expect(queries()).toEqual(['', 'tag:France', 'tag:France']);
    expect(Array.from(store.ids())).toEqual([1, 2, 3]);
    expect([...store.selection()]).toEqual([1]);
    await changeTags('-beach type:image');
    expect(queries().slice(3)).toEqual(['-beach type:image', '-beach type:image']);

    // Nothing these compare depends on the names of tags.
    await changeTags('is:untagged');
    await changeTags('IS:Untagged type:video size:>10mb in:"/Volumes/My Photos"');
    await changeTags('');
    expect(queries().slice(5)).toEqual([
      'is:untagged',
      'IS:Untagged type:video size:>10mb in:"/Volumes/My Photos"',
      '',
    ]);
    expect([...store.selection()]).toEqual([1]);
  });

  it('fetches missing summaries once and refreshes stale ones without dropping them', async () => {
    const { store, worker } = setup();
    let name = 'before.jpg';
    worker.respond('getFiles', (ids) => ids.map((id) => summary(id, name)));

    store.ensureLoaded([1, 2]);
    store.ensureLoaded([1, 2]);
    await settle();
    expect(worker.callsTo('getFiles')).toEqual([[[1, 2]]]);
    expect(store.summary(1)?.name).toBe('before.jpg');

    name = 'after.jpg';
    worker.emit('mediaChanged', { ids: [1] });
    expect(store.summary(1)?.name).toBe('before.jpg');
    store.ensureLoaded([1, 2]);
    await settle();
    expect(worker.callsTo('getFiles').at(-1)).toEqual([[1]]);
    expect(store.summary(1)?.name).toBe('after.jpg');
  });

  it('ignores invalidations for uncached ids and re-fetches summaries invalidated in flight', async () => {
    const { store, worker } = setup();
    let version = 1;
    const inflight = Promise.withResolvers<FileSummary[]>();
    worker.respond('getFiles', (ids) =>
      version === 1 ? inflight.promise : ids.map((id) => summary(id, `v${version}.jpg`)),
    );

    const before = store.invalidated();
    worker.emit('mediaChanged', { ids: [999] });
    expect(store.invalidated()).toBe(before);

    store.ensureLoaded([1]);
    await settle();
    // Invalidated while the initial getFiles call is still pending.
    worker.emit('mediaChanged', { ids: [1] });
    expect(store.invalidated()).toBe(before);

    version = 2;
    inflight.resolve([summary(1, 'v1.jpg')]);
    await settle();
    expect(store.summary(1)?.name).toBe('v1.jpg');
    expect(store.invalidated()).toBe(before + 1);

    store.ensureLoaded([1]);
    await settle();
    expect(store.summary(1)?.name).toBe('v2.jpg');
  });

  it('handles worker reconnect while status is still pending without unhandled rejections', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { store, worker } = setup();
    TestBed.tick();

    worker.respond('getStatus', () => ({
      totalFiles: 5,
      scanning: null,
      pendingThumbnails: 0,
      offlineRoots: 0,
      duplicateCheck: null,
      tagTransfer: null,
      removingFolders: 0,
    }));
    worker.reconnect();
    TestBed.tick();
    await settle();

    expect(store.status()?.totalFiles).toBe(5);
  });

  it('shows a star on tiles at once, and as the worker has it when the change fails', async () => {
    const { store, worker } = setup();
    worker.respond('getFiles', (ids) => ids.map((id) => summary(id)));
    store.ensureLoaded([1, 2]);
    await settle();
    let fail = false;
    worker.respond('setFavorite', () => (fail ? Promise.reject(new Error('gone')) : undefined));

    const starring = store.setFavorite([1], true);
    expect(store.summary(1)?.favorite).toBe(true);
    await starring;
    expect(worker.callsTo('setFavorite')).toEqual([[[1], true]]);

    fail = true;
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await expect(store.setFavorite([2], true)).rejects.toThrow('gone');
    // Fetched again from the worker once visible.
    store.ensureLoaded([2]);
    await settle();
    expect(store.summary(2)?.favorite).toBe(false);
  });

  it('toggles the star of several files as the worker answers', async () => {
    const { store, worker } = setup();
    worker.respond('getFiles', (ids) => ids.map((id) => summary(id)));
    store.ensureLoaded([1, 2]);
    await settle();
    worker.respond('toggleFavorite', () => true);

    await store.toggleFavorite([1, 2]);
    expect(worker.callsTo('toggleFavorite')).toEqual([[[1, 2]]]);
    expect([store.summary(1)?.favorite, store.summary(2)?.favorite]).toEqual([true, true]);
  });

  it('refreshes a text search and prunes the selection when its catalog is removed', async () => {
    const { store, worker } = setup();
    let ids = [1];
    worker.respond('search', () => result(...ids));
    store.query.set('type:video elephant');
    TestBed.tick();
    await settle();
    store.select(0, 'replace');

    ids = [];
    worker.emit('catalogChanged', null);
    await settle();
    expect(Array.from(store.ids())).toEqual([]);
    expect(store.selection().size).toBe(0);
  });

  it('adds, shrinks and reverses additive ranges without dropping earlier selections', async () => {
    const { store, worker } = setup();
    worker.respond('search', () => result(10, 11, 12, 13, 14, 15, 16, 17, 18, 19));
    TestBed.tick();
    await settle();
    const selected = (): number[] => [...store.selection()].sort((a, b) => a - b);

    // First range: 1..2
    store.select(1, 'replace');
    store.select(2, 'range');
    expect(selected()).toEqual([11, 12]);

    // Ctrl+click 5 sets a new anchor and keeps 1..2; Ctrl+Shift+click 7 adds 5..7.
    store.select(5, 'toggle');
    store.select(7, 'add-range');
    expect(selected()).toEqual([11, 12, 15, 16, 17]);

    // Tightening the additive range drops only 7, keeping 1..2 and 5..6.
    store.select(6, 'add-range');
    expect(selected()).toEqual([11, 12, 15, 16]);

    // Crossing back past anchor 5 selects 4..5 while still keeping 1..2.
    store.select(4, 'add-range');
    expect(selected()).toEqual([11, 12, 14, 15]);

    // A plain Shift-click replaces with anchor..index (5..8).
    store.select(8, 'range');
    expect(selected()).toEqual([15, 16, 17, 18]);

    // Moving focus without changing selection leaves the anchor and selection intact.
    store.select(2, 'focus');
    expect(store.focusedIndex()).toBe(2);
    expect(selected()).toEqual([15, 16, 17, 18]);
  });

  it('keeps focus on the same item or clamps to the neighbor when the same search refreshes', async () => {
    const { store, worker } = setup();
    let ids = [10, 11, 12, 13, 14];
    worker.respond('search', () => result(...ids));
    TestBed.tick();
    await settle();

    // Focus 12 (index 2). Removing 10 before it keeps focus on 12 (now index 1).
    store.select(2, 'replace');
    ids = [11, 12, 13, 14];
    worker.emit('filesChanged', { ids: [10] });
    await settle();
    expect(store.focusedIndex()).toBe(1);
    expect(store.focusedId()).toBe(12);

    // Removing 12 itself clamps focus to the next tile (13 at index 1).
    ids = [11, 13, 14];
    worker.emit('filesChanged', { ids: [12] });
    await settle();
    expect(store.focusedIndex()).toBe(1);
    expect(store.focusedId()).toBe(13);
    expect([...store.selection()]).toEqual([]);

    // Removing the last tile (14) while focused clamps to the new last tile (13).
    store.select(2, 'replace');
    ids = [11, 13];
    worker.emit('filesChanged', { ids: [14] });
    await settle();
    expect(store.focusedIndex()).toBe(1);
    expect(store.focusedId()).toBe(13);

    // A new query resets focus.
    store.query.set('tag:vacation');
    TestBed.tick();
    await settle();
    expect(store.focusedIndex()).toBe(-1);
  });

  it('says why a file was not moved to the Trash, without the channel name', async () => {
    const { store } = setup({
      ...fakeDesktop,
      trashFile: () =>
        Promise.reject(
          new Error("Error invoking remote method 'shell:trash-file': Error: No identical copy."),
        ),
    });
    await expect(store.trash(1)).rejects.toThrow(/^No identical copy\.$/);
  });

  it('forwards non-empty file drags to the desktop bridge and ignores empty drags', async () => {
    const dragFiles = vi.fn<DesktopBridge['dragFiles']>(() => Promise.resolve());
    const { store } = setup({ ...fakeDesktop, dragFiles });

    store.dragFiles([]);
    expect(dragFiles).not.toHaveBeenCalled();

    store.dragFiles([4, 5], 5);
    expect(dragFiles).toHaveBeenCalledWith([4, 5], 5);
    await settle();
  });
});
