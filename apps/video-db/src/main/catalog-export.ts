import type { WorkerHost } from '@sg/electron-kit/main';
import { isInside } from '@sg/electron-kit/node';
import type { ExportSummary } from '@shared/model';
import { PRODUCT_NAME } from '@shared/product';
import type { WorkerHostApi } from '@shared/worker-api';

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
