import type { WorkerHost } from '@sg/electron-kit/main';
import type { WorkerHostApi } from '@shared/worker-api';
import type { Item, NativeImage } from 'electron';
import { app, nativeImage } from 'electron';

/**
 * 32×32 rounded media tile PNG, used only if neither a cached thumbnail nor the OS file icon is
 * available: macOS refuses `startDrag` with an empty `NativeImage`.
 */
export const FALLBACK_DRAG_ICON_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAMAAABEpIrGAAAAsVBMVEVMaXFKT1xSWGZRV2VRWGZRV2Z/f39RWGVRWGZRV2VRV2ZRWGZRWGVVVWdRV2VRV2RTWGRSWWZQV2NKUF1KUFxSWGVSWGUsLzZITlpITlmNlaWDiplSWGZDR1MvMjqCiZgvMjlrcX0tMDddYm5HTVZCR1JDSFMuMjlyeYYuMThiZ3N6gI8xNTs0OD93f4xiaXWMlKNCRlBBRU6BiJcxNT1wd4RxeIU0N0CDippITFZITVclcbutAAAAF3RSTlMA/bOyh4YCv7v9iYT8Kv79Kygp/P2IhXBd3DQAAAAJcEhZcwAACxMAAAsTAQCanBgAAADQSURBVDjLtdPZDoIwEAVQgYKOCopbdaCgCOK+7///YRY08aEUjct96UNPJplkbqHwTupttSREJebj2yhbNaUnRAEgRgrKbhTTjPSZq6fzIaKSjKDBAanFMuBBMkJVqDRNjYNiVw66xR+D69kJc4GD6H8HQse//HkLSk/HRS6Yz3Dp8XcrAZMxIh4COlxvMkEwwCSrIeJunwWm+Mzgb2t+Bl6eHIG+/Gg7HJjAZIBV7aQYxB1lzvCYW7lXTwdoidVrWdWK8WhnQ9fE8mq6/VbzbzTSS2Z71kGtAAAAAElFTkSuQmCC',
  'base64',
);

export interface DragSender {
  readonly isDestroyed: () => boolean;
  readonly startDrag: (item: Item) => void;
}

export interface FileDragDeps {
  readonly createImageFromBuffer: (buffer: Buffer) => NativeImage;
  readonly getFileIcon: (filePath: string) => Promise<NativeImage>;
}

const defaultDeps: FileDragDeps = {
  createImageFromBuffer: (buffer) => nativeImage.createFromBuffer(buffer),
  getFileIcon: (filePath) => app.getFileIcon(filePath, { size: 'normal' }),
};

/**
 * Creates a main-process drag-out handler that resolves indexed files through the worker, builds a
 * guaranteed non-empty drag icon, discards stale requests superseded by a newer drag or a closed
 * window, and starts the native OS file drag.
 */
export function createFileDragHandler(
  worker: Pick<WorkerHost<WorkerHostApi>, 'call'>,
  deps: FileDragDeps = defaultDeps,
): (sender: DragSender, ids: readonly number[], primaryId?: number) => Promise<void> {
  const sequences = new WeakMap<DragSender, number>();
  let cachedFallback: NativeImage | null = null;

  const fallbackIcon = (): NativeImage => {
    cachedFallback ??= deps.createImageFromBuffer(FALLBACK_DRAG_ICON_PNG);
    return cachedFallback;
  };

  return async (sender, ids, primaryId) => {
    if (sender.isDestroyed()) {
      return;
    }
    const token = (sequences.get(sender) ?? 0) + 1;
    sequences.set(sender, token);
    const stale = (): boolean => sender.isDestroyed() || sequences.get(sender) !== token;

    const prepared = await worker.call('prepareDrag', ids, primaryId);
    if (stale()) {
      return;
    }
    const [first] = prepared.paths;
    if (first === undefined) {
      return;
    }

    const icon = await resolveDragIcon(prepared.iconPng, first, deps, fallbackIcon);
    if (stale()) {
      return;
    }

    sender.startDrag(
      prepared.paths.length === 1
        ? { file: first, icon }
        : { file: first, files: [...prepared.paths], icon },
    );
  };
}

async function resolveDragIcon(
  iconPng: Uint8Array | null,
  firstPath: string,
  deps: FileDragDeps,
  fallbackIcon: () => NativeImage,
): Promise<NativeImage> {
  if (iconPng !== null && iconPng.byteLength > 0) {
    const thumbnail = deps.createImageFromBuffer(
      Buffer.from(iconPng.buffer, iconPng.byteOffset, iconPng.byteLength),
    );
    if (!thumbnail.isEmpty()) {
      return thumbnail;
    }
  }
  const fileIcon = await deps.getFileIcon(firstPath).catch(() => null);
  if (fileIcon !== null && !fileIcon.isEmpty()) {
    return fileIcon;
  }
  return fallbackIcon();
}
