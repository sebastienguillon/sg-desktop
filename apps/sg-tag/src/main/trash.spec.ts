import type { WorkerHost } from '@sg/electron-kit/main';
import type { WorkerHostApi } from '@shared/worker-api';
import { describe, expect, it, vi } from 'vitest';
import { trashFile, trashFiles } from './trash';

/** Longer than `vi.waitFor`'s 1 s, which a busy machine can take. */
const WAIT = { timeout: 10_000 };

describe('trashFile', () => {
  const setup = (prepare: () => Promise<string>, forget: () => Promise<void>) => {
    const calls: string[] = [];
    const worker = {
      call: (method: string, ...args: unknown[]) => {
        calls.push([method, ...args].join(' '));
        return method === 'prepareTrash' ? prepare() : forget();
      },
    } as unknown as Pick<WorkerHost<WorkerHostApi>, 'call'>;
    const trashItem = (filePath: string): Promise<void> => {
      calls.push(`trash ${filePath}`);
      return Promise.resolve();
    };
    return { calls, worker, trashItem };
  };

  it('trashes what the indexer vouches for, then lets it settle the file without waiting', async () => {
    const { calls, worker, trashItem } = setup(
      () => Promise.resolve('/library/a.jpg'),
      // The indexer's queue is busy with a scan.
      () => new Promise<void>(() => undefined),
    );

    await trashFile(worker, 7, trashItem);

    expect(calls).toEqual(['prepareTrash 7', 'trash /library/a.jpg', 'forgetFile 7 true']);
  });

  it('lets the indexer settle a file that could not be trashed', async () => {
    const { calls, worker } = setup(
      () => Promise.resolve('/library/a.jpg'),
      () => Promise.resolve(),
    );

    await expect(
      trashFile(worker, 7, () => Promise.reject(new Error('No Trash on this volume'))),
    ).rejects.toThrow('No Trash on this volume');
    expect(calls).toEqual(['prepareTrash 7', 'forgetFile 7 false']);
  });

  it('leaves alone a file the indexer refuses', async () => {
    const { calls, worker, trashItem } = setup(
      () => Promise.reject(new Error('No identical copy')),
      () => Promise.resolve(),
    );

    await expect(trashFile(worker, 7, trashItem)).rejects.toThrow('No identical copy');
    expect(calls).toEqual(['prepareTrash 7']);
  });

  it('only logs when the indexer cannot settle the file', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      const { worker, trashItem } = setup(
        () => Promise.resolve('/library/a.jpg'),
        () => Promise.reject(new Error('The indexer process exited')),
      );

      await trashFile(worker, 7, trashItem);
      await vi.waitFor(() => {
        expect(warn).toHaveBeenCalledWith(
          '[trash]',
          'Cannot settle trashed file 7:',
          'The indexer process exited',
        );
      }, WAIT);
    } finally {
      warn.mockRestore();
    }
  });
});

describe('trashFiles', () => {
  it('trashes prepared files, forgets missing ones, reports partial failures and settles every id', async () => {
    const calls: { readonly method: string; readonly args: readonly unknown[] }[] = [];
    const worker = {
      call: (method: string, ...args: unknown[]) => {
        calls.push({ method, args });
        if (method === 'prepareDeleteFiles') {
          return Promise.resolve({
            toTrash: [
              { id: 1, name: 'a.jpg', path: '/library/a.jpg' },
              { id: 2, name: 'locked.mp4', path: '/library/locked.mp4' },
            ],
            toForget: [3],
            skippedOffline: 1,
          });
        }
        return Promise.resolve();
      },
    } as unknown as Pick<WorkerHost<WorkerHostApi>, 'call'>;

    const result = await trashFiles(worker, [1, 2, 3, 4], (filePath) =>
      filePath.endsWith('locked.mp4')
        ? Promise.reject(new Error('File is in use'))
        : Promise.resolve(),
    );

    expect(result).toEqual({
      trashed: [1],
      forgotten: [3],
      skippedOffline: 1,
      failed: [{ id: 2, name: 'locked.mp4', message: 'File is in use' }],
    });
    expect(calls).toEqual([
      { method: 'prepareDeleteFiles', args: [[1, 2, 3, 4]] },
      { method: 'settleDeleteFiles', args: [{ trashed: [1], forgotten: [3], failed: [2] }] },
    ]);
  });

  it('skips settling when every selected file is offline', async () => {
    const worker = {
      call: vi.fn().mockResolvedValueOnce({ toTrash: [], toForget: [], skippedOffline: 2 }),
    } as unknown as Pick<WorkerHost<WorkerHostApi>, 'call'>;
    const trashItem = vi.fn(() => Promise.resolve());

    expect(await trashFiles(worker, [10, 11], trashItem)).toEqual({
      trashed: [],
      forgotten: [],
      skippedOffline: 2,
      failed: [],
    });
    expect(trashItem).not.toHaveBeenCalled();
    expect(worker.call).toHaveBeenCalledTimes(1);
  });
});
