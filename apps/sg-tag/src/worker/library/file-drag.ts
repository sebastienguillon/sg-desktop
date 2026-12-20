import { mapLimit } from '@sg/electron-kit/shared';
import type { PreparedDrag } from '@shared/worker-api';
import { stat } from 'node:fs/promises';
import { renderDragIcon } from '../thumbnails/renderers';
import type { DragTarget, FilesRepository } from './files-repository';
import { ThumbState } from './files-repository';

export interface PrepareDragOptions {
  readonly files: Pick<FilesRepository, 'dragTargets'>;
  readonly isOnline: (rootId: number) => boolean;
  readonly thumbnailPath: (id: number) => string;
  readonly renderIcon?: (thumbnailPath: string) => Promise<Uint8Array>;
  readonly fileExists?: (filePath: string) => Promise<boolean>;
}

/**
 * Resolves `ids` (deduplicated, preserving caller order) to indexed, online, existing files on
 * disk for a native OS drag, plus a small PNG icon from the cached thumbnail of `primaryId` (or
 * the first surviving file) when already rendered. Never blocks on thumbnail generation.
 */
export async function prepareDrag(
  ids: readonly number[],
  primaryId: number | undefined,
  options: PrepareDragOptions,
): Promise<PreparedDrag> {
  const unique = [...new Set(ids)];
  if (unique.length === 0) {
    return { paths: [], iconPng: null };
  }
  const byId = new Map(options.files.dragTargets(unique).map((row) => [row.id, row]));
  const online: DragTarget[] = [];
  for (const id of unique) {
    const target = byId.get(id);
    if (target !== undefined && options.isOnline(target.rootId)) {
      online.push(target);
    }
  }
  if (online.length === 0) {
    return { paths: [], iconPng: null };
  }
  const exists = options.fileExists ?? isRegularFile;
  const checked = await mapLimit(online, 16, async (target) =>
    (await exists(target.path)) ? target : null,
  );
  const surviving = checked.filter((target): target is DragTarget => target !== null);
  if (surviving.length === 0) {
    return { paths: [], iconPng: null };
  }
  const iconTarget =
    (primaryId === undefined ? undefined : surviving.find((target) => target.id === primaryId)) ??
    surviving[0];
  let iconPng: Uint8Array | null = null;
  if (iconTarget?.thumbState === ThumbState.ready) {
    const render = options.renderIcon ?? renderDragIcon;
    iconPng = await render(options.thumbnailPath(iconTarget.id)).catch(() => null);
  }
  return {
    paths: surviving.map((target) => target.path),
    iconPng,
  };
}

async function isRegularFile(filePath: string): Promise<boolean> {
  try {
    return (await stat(filePath)).isFile();
  } catch {
    return false;
  }
}
