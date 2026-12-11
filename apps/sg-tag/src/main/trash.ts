import type { WorkerHost } from '@sg/electron-kit/main';
import { createLogger, errorMessage } from '@sg/electron-kit/shared';
import type { TrashFailure, TrashFilesResult } from '@shared/model';
import type { WorkerHostApi } from '@shared/worker-api';

const log = createLogger('trash');

/**
 * Moves file `id` to the Trash, only once the indexer vouches for it: an identical copy stays on
 * disk and has its tags. The indexer then settles the file without being waited for: its queue may
 * be busy with a scan, and the outcome of trashing is known already.
 */
export async function trashFile(
  worker: Pick<WorkerHost<WorkerHostApi>, 'call'>,
  id: number,
  trashItem: (filePath: string) => Promise<void>,
): Promise<void> {
  const filePath = await worker.call('prepareTrash', id);
  let trashed = false;
  try {
    await trashItem(filePath);
    trashed = true;
  } finally {
    // Also when trashing failed: the indexer stops expecting the file to vanish, and takes back
    // the tags it gave its copies.
    worker.call('forgetFile', id, trashed).catch((error: unknown) => {
      log.warn(`Cannot settle trashed file ${String(id)}:`, errorMessage(error));
    });
  }
}

/**
 * Moves arbitrary selected files to the OS Trash / Recycle Bin (never silently unlinking if Trash
 * fails) and forgets missing entries from the library, then settles the batch in the indexer so
 * rows, cached thumbnails and orphaned auto-created tags are cleaned up before returning.
 */
export async function trashFiles(
  worker: Pick<WorkerHost<WorkerHostApi>, 'call'>,
  ids: readonly number[],
  trashItem: (filePath: string) => Promise<void>,
): Promise<TrashFilesResult> {
  const prepared = await worker.call('prepareDeleteFiles', ids);
  if (prepared.toTrash.length === 0 && prepared.toForget.length === 0) {
    return {
      trashed: [],
      forgotten: [],
      skippedOffline: prepared.skippedOffline,
      failed: [],
    };
  }
  const trashed: number[] = [];
  const failed: TrashFailure[] = [];
  try {
    for (const file of prepared.toTrash) {
      try {
        await trashItem(file.path);
        trashed.push(file.id);
      } catch (error) {
        failed.push({ id: file.id, name: file.name, message: errorMessage(error) });
      }
    }
  } finally {
    const failedIds = failed.map((item) => item.id);
    // Any file skipped due to an unexpected break is also treated as failed so its expectation clears.
    const handled = new Set([...trashed, ...failedIds]);
    for (const file of prepared.toTrash) {
      if (!handled.has(file.id)) {
        failedIds.push(file.id);
      }
    }
    await worker.call('settleDeleteFiles', {
      trashed,
      forgotten: prepared.toForget,
      failed: failedIds,
    });
  }
  return {
    trashed,
    forgotten: prepared.toForget,
    skippedOffline: prepared.skippedOffline,
    failed,
  };
}
