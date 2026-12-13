import { TestBed } from '@angular/core/testing';
import { ICON_NAMES } from '@sg/ui';
import type { TagEditResult, TagType, TagTypeDeleteResult, TagTypeEditResult } from '@shared/model';
import { TAG_TYPE_ICONS } from '@shared/tag-types';
import { FakeWorkerClient, settle } from '../testing/fake-worker-client';
import { TagTypesStore } from './tag-types-store';
import { WorkerClient } from './worker-client';

const DEFAULTS: readonly TagType[] = [
  { id: 1, key: 'date', name: 'Date', icon: 'calendar', kind: 'date', tagCount: 2 },
  { id: 2, key: 'person', name: 'Person', icon: 'user', kind: 'text', tagCount: 1 },
  { id: 3, key: 'place', name: 'Place', icon: 'map-pin', kind: 'text', tagCount: 0 },
];

describe('TagTypesStore', () => {
  it('maps every curated tag type icon to a symbol in the UI kit sprite', () => {
    const spriteIcons: ReadonlySet<string> = new Set(ICON_NAMES);
    for (const icon of TAG_TYPE_ICONS) {
      expect(spriteIcons.has(icon), icon).toBe(true);
    }
  });

  it('loads tag types, falls back to default keys beforehand and reloads on tagsChanged', async () => {
    const worker = new FakeWorkerClient();
    let current = DEFAULTS;
    worker.respond('listTagTypes', () => current);
    TestBed.configureTestingModule({
      providers: [{ provide: WorkerClient, useValue: worker }],
    });

    const store = TestBed.inject(TagTypesStore);
    expect(store.loaded()).toBe(false);
    expect([...store.keys()].sort()).toEqual(['date', 'person', 'place']);

    TestBed.tick();
    await settle();
    expect(store.loaded()).toBe(true);
    expect(store.tagTypes()).toEqual(DEFAULTS);
    expect(store.byId().get(1)?.name).toBe('Date');
    expect(store.iconOf(1)).toBe('calendar');
    expect(store.iconOf(null)).toBeNull();
    expect(store.searchTerm({ id: 10, name: '2000-01' }, 1)).toBe('date:2000-01');
    expect(store.searchTerm({ id: 11, name: 'New York' }, 3)).toBe('place:"New York"');
    expect(store.searchTerm({ id: 12, name: 'Plain' }, null)).toBe('tag:Plain');

    current = [
      ...DEFAULTS,
      { id: 4, key: 'événement', name: 'Événement', icon: 'star', kind: 'text', tagCount: 0 },
    ];
    worker.emit('tagsChanged', null);
    await settle();
    expect(store.tagTypes()).toHaveLength(4);
    expect(store.keys().has('evenement')).toBe(true);

    const beforeReconnect = worker.callsTo('listTagTypes').length;
    worker.reconnect();
    TestBed.tick();
    await settle();
    expect(worker.callsTo('listTagTypes').length).toBeGreaterThan(beforeReconnect);
  });

  it('forwards tag type CRUD and tag assignment intents to the worker', async () => {
    const worker = new FakeWorkerClient();
    const camera: TagType = {
      id: 4,
      key: 'camera',
      name: 'Camera',
      icon: 'film',
      kind: 'text',
      tagCount: 0,
    };
    worker.respond('listTagTypes', () => DEFAULTS);
    worker.respond('createTagType', (): TagTypeEditResult => ({ ok: true, tagType: camera }));
    worker.respond('renameTagType', (): TagTypeEditResult => ({
      ok: true,
      tagType: { ...camera, name: 'Lens' },
    }));
    worker.respond('setTagTypeIcon', (): TagTypeEditResult => ({
      ok: true,
      tagType: { ...camera, icon: null },
    }));
    worker.respond('deleteTagType', (): TagTypeDeleteResult => ({ ok: true }));
    worker.respond('setTagType', (): TagEditResult => ({
      ok: true,
      tag: { id: 10, typeId: 4, name: 'Canon', aliases: [], parentIds: [], fileCount: 1 },
    }));
    TestBed.configureTestingModule({
      providers: [{ provide: WorkerClient, useValue: worker }],
    });

    const store = TestBed.inject(TagTypesStore);
    expect(await store.createTagType('Camera', 'film')).toEqual({ ok: true, tagType: camera });
    expect(await store.renameTagType(4, 'Lens')).toEqual({
      ok: true,
      tagType: { ...camera, name: 'Lens' },
    });
    expect(await store.setTagTypeIcon(4, null)).toEqual({
      ok: true,
      tagType: { ...camera, icon: null },
    });
    expect(await store.deleteTagType(4)).toEqual({ ok: true });
    expect((await store.setTagType(10, 4)).ok).toBe(true);

    expect(worker.callsTo('createTagType')).toEqual([['Camera', 'film']]);
    expect(worker.callsTo('renameTagType')).toEqual([[4, 'Lens']]);
    expect(worker.callsTo('setTagTypeIcon')).toEqual([[4, null]]);
    expect(worker.callsTo('deleteTagType')).toEqual([[4]]);
    expect(worker.callsTo('setTagType')).toEqual([[10, 4]]);
  });
});
