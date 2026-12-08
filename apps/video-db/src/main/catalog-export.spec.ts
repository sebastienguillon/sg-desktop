import type { WorkerHost } from '@sg/electron-kit/main';
import type { ExportSummary } from '@shared/model';
import type { WorkerHostApi } from '@shared/worker-api';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { exportCatalog } from './catalog-export';

describe('exportCatalog', () => {
  const dataDir = path.resolve('/profile/VideoDB');
  const exported: ExportSummary = {
    path: '',
    titles: 12,
    shows: 3,
    files: 40,
  };

  const setup = () => {
    const calls: unknown[][] = [];
    const worker = {
      call: (method: string, ...args: unknown[]) => {
        calls.push([method, ...args]);
        return Promise.resolve({ ...exported, path: args[0] });
      },
    } as unknown as Pick<WorkerHost<WorkerHostApi>, 'call'>;
    return { calls, worker };
  };

  it('has the worker export the catalog to the chosen file', async () => {
    const { calls, worker } = setup();
    const destination = path.resolve('/profile/Documents/VideoDB 2026-12-06.json');

    await expect(exportCatalog(worker, destination, dataDir)).resolves.toEqual({
      ...exported,
      path: destination,
    });
    expect(calls).toEqual([['exportCatalog', destination]]);
  });

  it('refuses a place inside the data folder without asking the worker', async () => {
    const { calls, worker } = setup();

    for (const destination of [
      dataDir,
      path.join(dataDir, 'catalog.db'),
      path.join(dataDir, 'backups', 'export.json'),
    ]) {
      await expect(exportCatalog(worker, destination, dataDir)).rejects.toThrow(
        "Choose a place outside VideoDB's data folder for the export.",
      );
    }
    expect(calls).toEqual([]);
  });
});
