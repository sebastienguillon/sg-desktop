import { createLogger } from '@sg/electron-kit/shared';
import type { LookupPlan, LookupProgress, LookupReport, LookupSubject } from '@shared/model';
import type { TitleRecord, TitlesRepository } from '../titles/titles-repository';
import type { LookupService } from './lookup-service';
import type { LookupFailure } from './tmdb';
import { LookupError } from './tmdb';

const log = createLogger('lookups');

/** Between two films: TMDb is asked one film at a time, and not in a rush. */
export const PAUSE_MS = 150;
/** After TMDb said it is asked too much: how long to wait before asking again, longer each time. */
export const BUSY_PAUSE_MS = 5_000;
/** How many times a film is asked again after TMDb said it is asked too much. */
export const BUSY_RETRIES = 3;

/** What would meet every film the same way: the lookups stop at once. */
const STOPPING: ReadonlySet<LookupFailure> = new Set(['no-key', 'refused', 'unreachable', 'busy']);

export interface ManyLookupsOptions {
  readonly lookup: LookupService;
  readonly titles: TitlesRepository;
  readonly now: () => number;
  /** Resolves after `ms`, or as soon as `signal` aborts. */
  readonly wait: (ms: number, signal: AbortSignal) => Promise<void>;
  readonly onProgress: (progress: LookupProgress) => void;
  /** Film, or show, `id` was given what TMDb knows of it, or listed to review. */
  readonly onChanged: (id: number) => void;
}

/**
 * Of films (or shows, as `subject` says) `ids`, those a lookup of many looks up, in this order:
 * the ones never looked up.
 */
function toLookUp(
  titles: TitlesRepository,
  ids: readonly number[],
  subject: LookupSubject,
): TitleRecord[] {
  const unique = [...new Set(ids)];
  const byId = new Map(titles.some(unique).map((title) => [title.id, title]));
  return unique.flatMap((id) => {
    const title = byId.get(id);
    return title?.kind === subject && title.lookedUpAt === null ? [title] : [];
  });
}

/** What `lookUpMany` would do with films, or shows, `ids`. */
export function planLookups(
  titles: TitlesRepository,
  ids: readonly number[],
  subject: LookupSubject,
): LookupPlan {
  const found = toLookUp(titles, ids, subject);
  return {
    titles: found.length,
    // A show without a year is sent by its name alone.
    withoutYear: subject === 'film' ? found.filter((film) => film.year === null).length : 0,
  };
}

type Outcome = 'matched' | 'missed' | 'failed' | 'gone' | 'stopped';

/**
 * Looks up on TMDb those of films `ids` that were never looked up, one after the other. A film is
 * given what TMDb knows of it when TMDb surely has it (`LookupService.sureMatch`), and stays
 * proposed; the others are listed to review. Stops when `signal` aborts, after the film being
 * looked up, and when TMDb refuses the key or cannot be reached: the films not reached are as
 * they were. Shows `ids` are looked up likewise, when `subject` says so.
 */
export async function lookUpMany(
  options: ManyLookupsOptions,
  ids: readonly number[],
  subject: LookupSubject,
  signal: AbortSignal,
): Promise<LookupReport> {
  const { titles, now, wait, onProgress, onChanged } = options;
  const startedAt = now();
  const found = toLookUp(titles, ids, subject).map((title) => title.id);
  const counts = { done: 0, matched: 0, missed: 0, failed: 0 };
  let outcome: LookupReport['outcome'] = 'done';
  let error: string | null = null;
  const progress = (): void => {
    onProgress({
      subject,
      done: counts.done,
      total: found.length,
      matched: counts.matched,
      missed: counts.missed,
    });
  };
  progress();
  for (const [index, id] of found.entries()) {
    if (index > 0) {
      await wait(PAUSE_MS, signal);
    }
    if (signal.aborted) {
      outcome = 'canceled';
      break;
    }
    let result: Outcome;
    try {
      result = await lookUpOne(options, id, subject, signal);
    } catch (stopping) {
      outcome = 'failed';
      error = stopping instanceof Error ? stopping.message : String(stopping);
      break;
    }
    if (result === 'stopped') {
      outcome = 'canceled';
      break;
    }
    if (result === 'matched' || result === 'missed' || result === 'failed') {
      counts[result]++;
    }
    if (result === 'matched' || result === 'missed') {
      onChanged(id);
    }
    counts.done++;
    progress();
  }
  return {
    subject,
    startedAt,
    finishedAt: now(),
    outcome,
    total: found.length,
    ...counts,
    error,
  };
}

/**
 * Looks film, or show, `id` up, asking again a little later when TMDb is asked too much. Rejects
 * with what would meet every one the same way.
 */
async function lookUpOne(
  { lookup, titles, wait }: ManyLookupsOptions,
  id: number,
  subject: LookupSubject,
  signal: AbortSignal,
): Promise<Outcome> {
  for (let attempt = 0; ; attempt++) {
    // Stopped while waiting to ask again.
    if (signal.aborted) {
      return 'stopped';
    }
    try {
      const sure = await lookup.sureMatch(id);
      if ('miss' in sure) {
        titles.setLookupMiss(id, sure.miss);
        return 'missed';
      }
      await lookup.applyMatch(id, sure.tmdbId, false, false);
      return 'matched';
    } catch (error) {
      if (!(error instanceof LookupError)) {
        if (titles.get(id) === undefined) {
          return 'gone';
        }
        log.warn(`Cannot look a ${subject} up:`, error);
        return 'failed';
      }
      if (error.reason === 'busy' && attempt < BUSY_RETRIES) {
        const delay = Math.max(BUSY_PAUSE_MS * (attempt + 1), error.retryAfterMs ?? 0);
        await wait(delay, signal);
        continue;
      }
      if (STOPPING.has(error.reason)) {
        throw error;
      }
      // TMDb has the film no more, or answered with an error: this film alone.
      return 'failed';
    }
  }
}
