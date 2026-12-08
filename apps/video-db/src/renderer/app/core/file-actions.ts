import { inject, Injectable, signal } from '@angular/core';
import { ipcErrorMessage } from '@sg/ui';
import { createLogger } from '@sg/electron-kit/shared';
import type { FileSummary } from '@shared/model';
import { DESKTOP } from './desktop';
import { WorkerClient } from './worker-client';

const log = createLogger('files');

/**
 * What is done with a file outside the catalog: playing it, showing it in its folder, taking a
 * frame of it.
 */
@Injectable({ providedIn: 'root' })
export class FileActions {
  private readonly desktop = inject(DESKTOP);
  private readonly worker = inject(WorkerClient);

  /** What acting on a file last failed with; `null` once another file is acted on. */
  readonly error = signal<string | null>(null);
  /** The files a frame is being taken from. */
  readonly taking = signal<ReadonlySet<number>>(new Set());
  /**
   * Increments when a frame is taken: the files shown are to be read again, for the copies of the
   * file share its frame.
   */
  readonly frameRevision = signal(0);
  /** The frames taken since the app started, by file: shown before the files are read again. */
  private readonly taken = signal<ReadonlyMap<number, string>>(new Map());

  /** Opens the file in the system's player. */
  open(id: number): void {
    this.error.set(null);
    this.desktop.openFile(id).catch((error: unknown) => {
      log.warn('Cannot open file:', error);
      this.error.set(ipcErrorMessage(error));
    });
  }

  /** Shows the file in the system's file manager. */
  reveal(id: number): void {
    this.error.set(null);
    this.desktop.revealFile(id).catch((error: unknown) => {
      log.warn('Cannot reveal file:', error);
      this.error.set(ipcErrorMessage(error));
    });
  }

  /** The frame of a file, once one was taken; `null` before. Reactive. */
  frameOf(file: FileSummary): string | null {
    return file.frame ?? this.taken().get(file.id) ?? null;
  }

  /** Takes a frame of the file, for `frameOf` to give; says why when none can be taken. */
  async takeFrame(id: number): Promise<void> {
    if (this.taking().has(id)) {
      return;
    }
    this.error.set(null);
    this.taking.update((ids) => new Set(ids).add(id));
    try {
      const frame = await this.worker.call('takeFrame', id);
      this.taken.update((frames) => new Map(frames).set(id, frame));
      this.frameRevision.update((revision) => revision + 1);
    } catch (error) {
      log.warn('Cannot take a frame:', error);
      this.error.set(error instanceof Error ? error.message : String(error));
    } finally {
      this.taking.update((ids) => {
        const left = new Set(ids);
        left.delete(id);
        return left;
      });
    }
  }
}
