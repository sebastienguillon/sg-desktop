import path from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import type { RootRecord } from './roots-repository';
import type { TestLibrary } from '../testing/test-library';
import { createTestLibrary } from '../testing/test-library';
import { FileDeleter } from './file-deleter';

describe('FileDeleter', () => {
  let library: TestLibrary;
  let onlineRoot: RootRecord;
  let offlineRoot: RootRecord;
  let offline: Set<number>;
  let transferring: boolean;
  let expected: number[];
  let deleter: FileDeleter;

  const insert = (root: RootRecord, name: string): number =>
    library.files.insert({
      rootId: root.id,
      path: path.join(root.path, name),
      dir: '',
      name,
      ext: 'jpg',
      kind: 'image',
      size: 1_000,
      mtimeMs: 1,
      birthtimeMs: null,
      fileId: null,
    });

  beforeEach(() => {
    library = createTestLibrary();
    onlineRoot = library.roots.list()[0]!;
    offlineRoot = library.roots.insert(path.resolve('/external-drive'));
    offline = new Set([offlineRoot.id]);
    transferring = false;
    expected = [];
    deleter = new FileDeleter({
      files: library.files,
      isOnline: (rootId) => !offline.has(rootId),
      isTransferringTags: () => transferring,
      expectDeletion: (id) => expected.push(id),
    });
  });

  it('previews single, missing, offline and mixed selections accurately', () => {
    const present = insert(onlineRoot, 'a.jpg');
    const tagged = insert(onlineRoot, 'b.jpg');
    const missing = insert(onlineRoot, 'gone.jpg');
    const unplugged = insert(offlineRoot, 'drive.jpg');
    library.tags.addToFiles([tagged], ['trip']);
    library.files.setFavorite([missing], true);
    library.files.markMissing(missing, Date.now());

    expect(deleter.preview([present])).toEqual({
      total: 1,
      trashable: 1,
      missing: 0,
      offline: 0,
      withMetadata: 0,
      singleName: 'a.jpg',
      singleMissing: false,
      busy: false,
    });

    expect(deleter.preview([missing])).toEqual({
      total: 1,
      trashable: 0,
      missing: 1,
      offline: 0,
      withMetadata: 1,
      singleName: 'gone.jpg',
      singleMissing: true,
      busy: false,
    });

    expect(deleter.preview([unplugged])).toEqual({
      total: 1,
      trashable: 0,
      missing: 0,
      offline: 1,
      withMetadata: 0,
      singleName: null,
      singleMissing: false,
      busy: false,
    });

    expect(deleter.preview([present, tagged, missing, unplugged])).toEqual({
      total: 4,
      trashable: 2,
      missing: 1,
      offline: 1,
      withMetadata: 2,
      singleName: null,
      singleMissing: false,
      busy: false,
    });

    // Mixed selection with 1 actionable + 1 offline names the actionable file.
    expect(deleter.preview([tagged, unplugged])).toEqual({
      total: 2,
      trashable: 1,
      missing: 0,
      offline: 1,
      withMetadata: 1,
      singleName: 'b.jpg',
      singleMissing: false,
      busy: false,
    });

    transferring = true;
    expect(deleter.preview([present]).busy).toBe(true);
  });

  it('computes context menu state for single, missing, offline and multi-file selections', () => {
    const a = insert(onlineRoot, 'a.jpg');
    const b = insert(onlineRoot, 'b.jpg');
    const missing = insert(onlineRoot, 'gone.jpg');
    const unplugged = insert(offlineRoot, 'drive.jpg');
    library.files.setFavorite([a, missing], true);
    library.files.markMissing(missing, Date.now());

    expect(deleter.contextMenu([])).toBeNull();
    expect(deleter.contextMenu([999])).toBeNull();

    expect(deleter.contextMenu([a])).toEqual({
      count: 1,
      canOpen: true,
      canReveal: true,
      allFavorites: true,
      canDelete: true,
      missingOnly: false,
    });

    expect(deleter.contextMenu([missing])).toEqual({
      count: 1,
      canOpen: false,
      canReveal: false,
      allFavorites: true,
      canDelete: true,
      missingOnly: true,
    });

    expect(deleter.contextMenu([unplugged])).toEqual({
      count: 1,
      canOpen: false,
      canReveal: false,
      allFavorites: false,
      canDelete: false,
      missingOnly: false,
    });

    expect(deleter.contextMenu([a, b])).toEqual({
      count: 2,
      canOpen: false,
      canReveal: false,
      allFavorites: false,
      canDelete: true,
      missingOnly: false,
    });
  });

  it('prepares present and missing files, skips offline and duplicate pending ids, and refuses during tag transfer', () => {
    const a = insert(onlineRoot, 'a.jpg');
    const missing = insert(onlineRoot, 'gone.jpg');
    const unplugged = insert(offlineRoot, 'drive.jpg');
    library.files.markMissing(missing, Date.now());

    transferring = true;
    expect(() => deleter.prepare([a])).toThrow(
      'Tags are being exported or imported: delete files once that is done.',
    );
    transferring = false;

    const batch = deleter.prepare([a, a, missing, unplugged]);
    expect(batch).toEqual({
      toTrash: [{ id: a, name: 'a.jpg', path: path.join(onlineRoot.path, 'a.jpg') }],
      toForget: [missing],
      skippedOffline: 1,
    });
    expect(expected).toEqual([a]);

    // While pending, preparing the same ids skips them until released.
    expect(deleter.prepare([a, missing])).toEqual({
      toTrash: [],
      toForget: [],
      skippedOffline: 0,
    });

    deleter.release([a, missing]);
    expect(deleter.prepare([a]).toTrash.map((file) => file.id)).toEqual([a]);
  });
});
