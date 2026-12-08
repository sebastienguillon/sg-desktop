import type { WorkerHost } from '@sg/electron-kit/main';
import type { TagExportResult } from '@shared/model';
import type { WorkerHostApi } from '@shared/worker-api';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { exportFileName, exportTags } from './tag-transfer';

describe('exportTags', () => {
  const dataDir = path.resolve('/profile/SG Tag');
  const options = { appVersion: '2026.10.0', dataDir };
  const exported: TagExportResult = {
    path: '',
    files: 12,
    missing: 1,
    favorites: 0,
    tags: 5,
    definitions: 0,
    leftOut: 0,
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

  it('has the indexer export the tags to the chosen file', async () => {
    const { calls, worker } = setup();
    const destination = path.resolve('/profile/Documents/SG Tag tags 2026-10-19.jsonl');

    await expect(exportTags(worker, destination, options)).resolves.toEqual({
      ...exported,
      path: destination,
    });
    expect(calls).toEqual([['exportTags', destination, '2026.10.0']]);
  });

  it('refuses a place inside the data folder without asking the indexer', async () => {
    const { calls, worker } = setup();

    for (const destination of [
      path.join(dataDir, 'library.db'),
      path.join(dataDir, 'exports', 'tags.jsonl'),
    ]) {
      await expect(exportTags(worker, destination, options)).rejects.toThrow(
        'Choose a place outside SG Tag’s data folder for the tags export.',
      );
    }
    expect(calls).toEqual([]);
  });
});

describe('exportFileName', () => {
  it('names the export after the local date', () => {
    expect(exportFileName(new Date(2026, 9, 19, 0, 30))).toBe('SG Tag tags 2026-10-19.jsonl');
    expect(exportFileName(new Date(2026, 9, 19, 23, 30))).toBe('SG Tag tags 2026-10-19.jsonl');
    expect(exportFileName(new Date(2027, 0, 2))).toBe('SG Tag tags 2027-01-02.jsonl');
  });
});
