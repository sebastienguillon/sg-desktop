import type { WorkerHost } from '@sg/electron-kit/main';
import type { PreparedDrag, WorkerHostApi } from '@shared/worker-api';
import type { Item, NativeImage } from 'electron';
import sharp from 'sharp';
import { describe, expect, it, vi } from 'vitest';
import type { DragSender, FileDragDeps } from './file-drag';
import { createFileDragHandler, FALLBACK_DRAG_ICON_PNG } from './file-drag';

function fakeImage(label: string, empty = false): NativeImage {
  return { label, isEmpty: () => empty } as unknown as NativeImage;
}

describe('createFileDragHandler', () => {
  const setup = (overrides: Partial<FileDragDeps> = {}) => {
    const call = vi.fn();
    const worker = { call } as unknown as Pick<WorkerHost<WorkerHostApi>, 'call'>;
    let destroyed = false;
    const startDrag = vi.fn<(item: Item) => void>();
    const sender: DragSender = {
      isDestroyed: () => destroyed,
      startDrag,
    };
    const fallback = fakeImage('fallback');
    const deps: FileDragDeps = {
      createImageFromBuffer: vi.fn((buffer: Buffer) =>
        buffer.equals(FALLBACK_DRAG_ICON_PNG) ? fallback : fakeImage('thumb'),
      ),
      getFileIcon: vi.fn(() => Promise.resolve(fakeImage('os-icon'))),
      ...overrides,
    };
    const drag = createFileDragHandler(worker, deps);
    return {
      call,
      sender,
      startDrag,
      deps,
      fallback,
      drag,
      destroy: () => {
        destroyed = true;
      },
    };
  };

  it('starts a single-file native drag with the cached thumbnail icon', async () => {
    const { call, sender, startDrag, deps, drag } = setup();
    const png = new Uint8Array([137, 80, 78, 71]);
    call.mockResolvedValueOnce({ paths: ['/media/a.jpg'], iconPng: png } satisfies PreparedDrag);

    await drag(sender, [7], 7);

    expect(call).toHaveBeenCalledWith('prepareDrag', [7], 7);
    expect(deps.getFileIcon).not.toHaveBeenCalled();
    expect(startDrag).toHaveBeenCalledTimes(1);
    const [item] = startDrag.mock.calls[0]!;
    expect(item.file).toBe('/media/a.jpg');
    expect(item.files).toBeUndefined();
    expect((item.icon as unknown as { label: string }).label).toBe('thumb');
  });

  it('passes files for multi-file drags and falls back to the OS file icon then the built-in PNG', async () => {
    const { call, sender, startDrag, deps, fallback, drag } = setup();
    call.mockResolvedValueOnce({
      paths: ['/media/a.jpg', '/media/b.mp4'],
      iconPng: null,
    } satisfies PreparedDrag);

    await drag(sender, [7, 8], 8);

    expect(deps.getFileIcon).toHaveBeenCalledWith('/media/a.jpg');
    const [firstItem] = startDrag.mock.calls[0]!;
    expect(firstItem.file).toBe('/media/a.jpg');
    expect(firstItem.files).toEqual(['/media/a.jpg', '/media/b.mp4']);
    expect((firstItem.icon as unknown as { label: string }).label).toBe('os-icon');

    // When the OS file icon fails or is empty, the guaranteed non-empty PNG fallback is used.
    vi.mocked(deps.getFileIcon).mockRejectedValueOnce(new Error('unavailable'));
    call.mockResolvedValueOnce({ paths: ['/media/c.jpg'], iconPng: null } satisfies PreparedDrag);

    await drag(sender, [9]);

    const [secondItem] = startDrag.mock.calls[1]!;
    expect(secondItem.icon).toBe(fallback);
  });

  it('skips startDrag when no files are available or when superseded or destroyed', async () => {
    const { call, sender, startDrag, drag, destroy } = setup();
    call.mockResolvedValueOnce({ paths: [], iconPng: null } satisfies PreparedDrag);

    await drag(sender, [1]);
    expect(startDrag).not.toHaveBeenCalled();

    // A newer drag supersedes an earlier in-flight preparation.
    const first = Promise.withResolvers<PreparedDrag>();
    const second = Promise.withResolvers<PreparedDrag>();
    call.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);

    const run1 = drag(sender, [1]);
    const run2 = drag(sender, [2]);
    second.resolve({ paths: ['/media/two.jpg'], iconPng: null });
    await run2;
    first.resolve({ paths: ['/media/one.jpg'], iconPng: null });
    await run1;

    expect(startDrag).toHaveBeenCalledTimes(1);
    expect(startDrag.mock.calls[0]?.[0].file).toBe('/media/two.jpg');

    // Destroyed sender never triggers startDrag.
    const third = Promise.withResolvers<PreparedDrag>();
    call.mockReturnValueOnce(third.promise);
    const run3 = drag(sender, [3]);
    destroy();
    third.resolve({ paths: ['/media/three.jpg'], iconPng: null });
    await run3;
    expect(startDrag).toHaveBeenCalledTimes(1);
  });

  it('ships a valid 32x32 PNG fallback icon', async () => {
    const metadata = await sharp(FALLBACK_DRAG_ICON_PNG).metadata();
    expect(metadata.format).toBe('png');
    expect(metadata.width).toBe(32);
    expect(metadata.height).toBe(32);
  });
});
