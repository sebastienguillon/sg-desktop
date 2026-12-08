import type { WorkerHost } from '@sg/electron-kit/main';
import type { ExportSummary } from '@shared/model';
import { PRODUCT_NAME } from '@shared/product';
import type { WorkerHostApi } from '@shared/worker-api';
import path from 'node:path';

/**
 * `child` is `parent` or inside it. macOS and Windows volumes ignore case (and macOS, Unicode
 * normalization), so the comparison does too there.
 */
export function isInside(
  parent: string,
  child: string,
  platform: NodeJS.Platform = process.platform,
): boolean {
  const paths = platform === 'win32' ? path.win32 : path.posix;
  const fold = (value: string): string =>
    platform === 'darwin' || platform === 'win32' ? value.normalize('NFC').toLowerCase() : value;
  const relative = paths.relative(fold(parent), fold(child));
  return (
    relative === '' ||
    (relative !== '..' && !relative.startsWith(`..${paths.sep}`) && !paths.isAbsolute(relative))
  );
}

/**
 * Has the worker export the catalog to `destination`, chosen in the save dialog, unless it is in
 * the data folder: the export must never replace the catalog database or anything next to it.
 */
export async function exportCatalog(
  worker: Pick<WorkerHost<WorkerHostApi>, 'call'>,
  destination: string,
  dataDir: string,
): Promise<ExportSummary> {
  if (isInside(dataDir, destination)) {
    throw new Error(`Choose a place outside ${PRODUCT_NAME}'s data folder for the export.`);
  }
  return worker.call('exportCatalog', destination);
}
