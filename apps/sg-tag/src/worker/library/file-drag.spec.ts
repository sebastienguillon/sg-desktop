import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { TestLibrary } from '../testing/test-library';
import { createTestLibrary } from '../testing/test-library';
import { prepareDrag } from './file-drag';
import { ThumbState } from './files-repository';
import type { RootRecord } from './roots-repository';

describe('prepareDrag', () => {
  let dir: string;
  let library: TestLibrary;
  let onlineRoot: RootRecord;
  let offlineRoot: RootRecord;

  const insert = (root: RootRecord, name: string): { id: number; filePath: string } => {
    const filePath = path.join(root.path, name);
    const id = library.files.insert({
      rootId: root.id,
      path: filePath,
      dir: '',
      name,
      ext: 'jpg',
      kind: 'image',
      size: 1_000,
      mtimeMs: 1,
      birthtimeMs: null,
      fileId: null,
    });
    return { id, filePath };
  };

  beforeEach(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), 'sg-tag-drag-'));
    library = createTestLibrary();
    onlineRoot = library.roots.insert(dir);
    offlineRoot = library.roots.insert(path.resolve('/external-drive'));
  });

  afterEach(async () => {
    library.db.close();
    await rm(dir, { recursive: true, force: true });
  });

  it('resolves online existing files in caller order, skips offline/missing/vanished files and deduplicates ids', async () => {
    const first = insert(onlineRoot, 'first.jpg');
    const second = insert(onlineRoot, 'second.jpg');
    const missing = insert(onlineRoot, 'missing.jpg');
    const vanished = insert(onlineRoot, 'vanished.jpg');
    const offline = insert(offlineRoot, 'drive.jpg');

    await writeFile(first.filePath, 'a');
    await writeFile(second.filePath, 'b');
    library.files.markMissing(missing.id, Date.now());

    const result = await prepareDrag(
      [second.id, missing.id, offline.id, vanished.id, first.id, second.id, 99_999],
      undefined,
      {
        files: library.files,
        isOnline: (rootId) => rootId !== offlineRoot.id,
        thumbnailPath: (id) => path.join(dir, `${id}.webp`),
      },
    );

    expect(result.paths).toEqual([second.filePath, first.filePath]);
    expect(result.iconPng).toBeNull();
  });

  it('returns an empty result when no selected file is online and on disk', async () => {
    const offline = insert(offlineRoot, 'drive.jpg');
    const vanished = insert(onlineRoot, 'vanished.jpg');

    expect(
      await prepareDrag([offline.id, vanished.id], offline.id, {
        files: library.files,
        isOnline: (rootId) => rootId !== offlineRoot.id,
        thumbnailPath: (id) => path.join(dir, `${id}.webp`),
      }),
    ).toEqual({ paths: [], iconPng: null });
  });

  it('scales the primary file cached WebP thumbnail into a PNG drag icon', async () => {
    const first = insert(onlineRoot, 'first.jpg');
    const primary = insert(onlineRoot, 'primary.jpg');
    await writeFile(first.filePath, 'a');
    await writeFile(primary.filePath, 'b');

    const thumbPath = path.join(dir, `${primary.id}.webp`);
    await sharp({
      create: { width: 320, height: 160, channels: 3, background: { r: 24, g: 120, b: 220 } },
    })
      .webp()
      .toFile(thumbPath);
    library.files.setThumb(primary.id, ThumbState.ready);

    const result = await prepareDrag([first.id, primary.id], primary.id, {
      files: library.files,
      isOnline: () => true,
      thumbnailPath: (id) => path.join(dir, `${id}.webp`),
    });

    expect(result.paths).toEqual([first.filePath, primary.filePath]);
    expect(result.iconPng).not.toBeNull();
    const metadata = await sharp(result.iconPng!).metadata();
    expect(metadata.format).toBe('png');
    expect(metadata.width).toBe(96);
    expect(metadata.height).toBe(48);
  });

  it('falls back to a null icon when the cached thumbnail is missing or unreadable', async () => {
    const first = insert(onlineRoot, 'first.jpg');
    await writeFile(first.filePath, 'a');
    library.files.setThumb(first.id, ThumbState.ready);

    const result = await prepareDrag([first.id], first.id, {
      files: library.files,
      isOnline: () => true,
      thumbnailPath: (id) => path.join(dir, `missing-${id}.webp`),
    });

    expect(result).toEqual({ paths: [first.filePath], iconPng: null });
  });
});
