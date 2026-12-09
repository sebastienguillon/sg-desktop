import { computed, inject, Injectable, signal } from '@angular/core';
import { createLogger } from '@sg/electron-kit/shared';
import type { LookupPlan, LookupReport, LookupSubject } from '@shared/model';
import { StatusStore } from './status-store';
import { WorkerClient } from './worker-client';

const log = createLogger('lookups');

/** Why lookups of many films, or shows, could not start. */
export interface LookupsError {
  readonly subject: LookupSubject;
  readonly message: string;
}

/**
 * Lookups of many films, or shows, on TMDb: the one under way, what the last one did, and why one
 * could not start. How far it is comes with the status of the worker. One runs at a time.
 */
@Injectable({ providedIn: 'root' })
export class LookupsStore {
  private readonly worker = inject(WorkerClient);
  private readonly status = inject(StatusStore).status;
  /** When the report put away ended. */
  private readonly dismissed = signal<number | null>(null);

  /** A key for TMDb is known. */
  readonly ready = computed(() => this.status()?.lookupReady === true);
  /** How far the lookups under way are; `null` when none run. */
  readonly running = computed(() => this.status()?.lookups ?? null);
  /** Why the last lookups could not start. */
  readonly error = signal<LookupsError | null>(null);
  /** What the last lookups did, unless put away or followed by others under way. */
  readonly report = computed<LookupReport | null>(() => {
    const report = this.status()?.lastLookups ?? null;
    return report === null || this.running() !== null || report.finishedAt === this.dismissed()
      ? null
      : report;
  });

  /** What looking films, or shows, `ids` up would do. */
  plan(ids: readonly number[], subject: LookupSubject): Promise<LookupPlan> {
    return this.worker.call('planLookups', ids, subject);
  }

  /** Looks films, or shows, `ids` up; how far it is, then what it did, comes with the status. */
  async start(ids: readonly number[], subject: LookupSubject): Promise<void> {
    this.error.set(null);
    try {
      await this.worker.call('lookUpMany', ids, subject);
    } catch (error) {
      log.warn(`Cannot look ${subject}s up:`, error);
      this.error.set({ subject, message: error instanceof Error ? error.message : String(error) });
    }
  }

  stop(): void {
    void this.worker.call('cancelLookups').catch((error: unknown) => {
      log.warn('Cannot cancel lookups:', error);
    });
  }

  dismiss(report: LookupReport): void {
    this.dismissed.set(report.finishedAt);
  }
}
