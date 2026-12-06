import type { ExportSummary } from '@shared/model';
import { PRODUCT_NAME } from '@shared/product';
import path from 'node:path';
import type { WorkerHost } from './worker-host';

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
 * Has the worker export the catalogue to `destination`, chosen in the save dialog, unless it is in
 * the data folder: the export must never replace the catalogue database or anything next to it.
 */
export async function exportCatalogue(
  worker: Pick<WorkerHost, 'call'>,
  destination: string,
  dataDir: string,
): Promise<ExportSummary> {
  if (isInside(dataDir, destination)) {
    throw new Error(`Choose a place outside ${PRODUCT_NAME}'s data folder for the export.`);
  }
  return worker.call('exportCatalogue', destination);
}
