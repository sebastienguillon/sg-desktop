import type { WorkerHost } from '@sg/electron-kit/main';
import type { ExportSummary } from '@shared/model';
import type { WorkerHostApi } from '@shared/worker-api';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { exportCatalog, isInside } from './catalog-export';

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

describe('isInside', () => {
  it('ignores case on macOS and Windows, and Unicode normalization on macOS', () => {
    const mac = '/Users/Claire/Library/Application Support/VideoDB';
    expect(
      isInside(mac, '/users/CLAIRE/library/application support/videodb/catalog.db', 'darwin'),
    ).toBe(true);
    const accented = '/Users/René/Library/Application Support/VideoDB';
    expect(isInside(accented, `${accented.normalize('NFD')}/catalog.db`, 'darwin')).toBe(true);

    const windows = 'C:\\Users\\Claire\\AppData\\Roaming\\VideoDB';
    expect(
      isInside(windows, 'c:\\users\\claire\\appdata\\roaming\\videodb\\catalog.db', 'win32'),
    ).toBe(true);
    expect(
      isInside(windows, 'C:/Users/Claire/AppData/Roaming/VideoDB/backups/a.json', 'win32'),
    ).toBe(true);
  });

  it('respects case on Linux', () => {
    const linux = '/home/claire/.config/VideoDB';
    expect(isInside(linux, '/home/claire/.config/VideoDB/catalog.db', 'linux')).toBe(true);
    expect(isInside(linux, '/home/claire/.config/videodb/catalog.db', 'linux')).toBe(false);
  });

  it('includes the folder itself, but not its parent or a folder sharing its name', () => {
    const data = '/Users/claire/Library/Application Support/VideoDB';
    expect(isInside(data, data, 'darwin')).toBe(true);
    expect(isInside(data, `${data}/`, 'darwin')).toBe(true);
    expect(isInside(data, `${data}/..export.json`, 'darwin')).toBe(true);
    expect(isInside(data, '/Users/claire/Library/Application Support', 'darwin')).toBe(false);
    expect(isInside(data, `${data}/../export.json`, 'darwin')).toBe(false);
    expect(isInside(data, `${data} backups/export.json`, 'darwin')).toBe(false);
  });
});
