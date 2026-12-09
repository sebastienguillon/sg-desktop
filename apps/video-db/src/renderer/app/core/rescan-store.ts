import { computed, inject, Injectable, signal } from '@angular/core';
import { createLogger } from '@sg/electron-kit/shared';
import type { FolderChanges, FolderKind, RescanReport } from '@shared/model';
import { StatusStore } from './status-store';
import { WorkerClient } from './worker-client';

const log = createLogger('rescan');

/** What there is to say of the folders of one kind: what a rescan did, or what changed in them. */
export type FolderNews =
  | { readonly type: 'rescanned'; readonly report: RescanReport }
  | { readonly type: 'changed'; readonly changes: FolderChanges };

/**
 * Rescans of the folders of one kind, and what the check at launch found in them. What the worker
 * says comes with its status; what the user put away stays put away until there is news again.
 */
@Injectable({ providedIn: 'root' })
export class RescanStore {
  private readonly worker = inject(WorkerClient);
  private readonly status = inject(StatusStore).status;
  /** The times of the news put away: when a rescan ended, when a check ran. */
  private readonly dismissed = signal<ReadonlySet<number>>(new Set());

  /** Why the last rescan could not start. */
  readonly error = signal<string | null>(null);
  /** A scan runs, of any folder: one runs at a time. */
  readonly busy = computed(() => (this.status()?.scan ?? null) !== null);

  /** The kind of folders being rescanned, if any. */
  readonly rescanning = computed<FolderKind | null>(() => this.status()?.rescan?.kind ?? null);

  /** What there is to say of the folders of `kind`, unless put away. */
  news(kind: FolderKind): FolderNews | null {
    const status = this.status();
    if (status === null || this.rescanning() === kind) {
      return null;
    }
    const report = status.lastRescan[kind];
    const changes = status.changes[kind];
    const dismissed = this.dismissed();
    if (report !== null && !dismissed.has(report.finishedAt)) {
      return { type: 'rescanned', report };
    }
    if (changes !== null && !dismissed.has(changes.checkedAt) && worthSaying(changes)) {
      return { type: 'changed', changes };
    }
    return null;
  }

  dismiss(news: FolderNews): void {
    const time = news.type === 'rescanned' ? news.report.finishedAt : news.changes.checkedAt;
    this.dismissed.update((times) => new Set([...times, time]));
  }

  /** Scans all the folders of `kind`; the report comes with the status. */
  async rescan(kind: FolderKind): Promise<void> {
    this.error.set(null);
    try {
      await this.worker.call('rescan', kind);
    } catch (error) {
      log.warn('Cannot rescan:', error);
      this.error.set(error instanceof Error ? error.message : String(error));
    }
  }

  stop(): void {
    void this.worker.call('cancelScan').catch((error: unknown) => {
      log.warn('Cannot cancel scan:', error);
    });
  }
}

/** Whether a check found anything to tell. */
function worthSaying(changes: FolderChanges): boolean {
  return (
    changes.added +
      changes.changed +
      changes.moved +
      changes.gone +
      changes.returned +
      changes.unreachable +
      changes.unscanned >
    0
  );
}
