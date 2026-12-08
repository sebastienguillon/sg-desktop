import type { WorkerHost } from '@sg/electron-kit/main';
import { isInside } from '@sg/electron-kit/node';
import type { TagExportResult } from '@shared/model';
import { PRODUCT_NAME } from '@shared/product';
import type { WorkerHostApi } from '@shared/worker-api';

export const TAGS_EXPORT_FILTER: Electron.FileFilter = {
  name: `${PRODUCT_NAME} tags export`,
  extensions: ['jsonl'],
};

/** `SG Tag tags 2026-10-19.jsonl`, in local time: successive exports sit side by side. */
export function exportFileName(date: Date): string {
  const day = [date.getFullYear(), date.getMonth() + 1, date.getDate()]
    .map((part) => String(part).padStart(2, '0'))
    .join('-');
  return `${PRODUCT_NAME} tags ${day}.jsonl`;
}

/**
 * Has the indexer export the tags to `destination`, chosen in the save dialog, unless it is in the
 * data folder: the export must never replace the library database or anything next to it.
 */
export async function exportTags(
  worker: Pick<WorkerHost<WorkerHostApi>, 'call'>,
  destination: string,
  options: { readonly appVersion: string; readonly dataDir: string },
): Promise<TagExportResult> {
  if (isInside(options.dataDir, destination)) {
    throw new Error('Choose a place outside SG Tag’s data folder for the tags export.');
  }
  return worker.call('exportTags', destination, options.appVersion);
}
