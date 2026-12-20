import { createLogger, errorMessage } from '@sg/electron-kit/shared';
import type { ClearScope } from '@shared/desktop-api';
import { downloadArgs } from '@shared/download';
import type {
  DownloadItem,
  DownloadOptions,
  DownloadRecovery,
  DownloadState,
  DownloadStateKind,
} from '@shared/model';
import { randomUUID } from 'node:crypto';
import { rm } from 'node:fs/promises';
import path from 'node:path';
import { CanceledError } from '../media/runner';
import type { DownloadFailure } from './recovery';
import { classifyFailure, failureMessage, recoveryFor } from './recovery';
import type { YtDlpWorkspace } from './yt-dlp';
import type { YtDlpEvent } from './yt-dlp-runner';
import { machineArgs, runYtDlp, YtDlpError } from './yt-dlp-runner';

const log = createLogger('downloads');

/** Changes the user did not make (see `DownloadQueueOptions.onChange`) are emitted at most this often. */
const EMIT_INTERVAL_MS = 200;

const YT_DLP_MISSING =
  'yt-dlp was not found: download it in Settings, or install it, then look again.';
const FINISHED: readonly DownloadStateKind[] = ['done', 'failed', 'canceled'];
const RETRYABLE: readonly DownloadStateKind[] = ['failed', 'canceled'];
/** A run of yt-dlp is starting: nothing is known of it yet. */
const STARTING: DownloadState = {
  kind: 'running',
  phase: 'starting',
  progress: null,
  speed: null,
  etaSec: null,
  entry: null,
};

export interface DownloadQueueOptions {
  /** The yt-dlp to run, asked when a download starts (it may have been installed since); `null` when none. */
  readonly ytDlp: () => string | null;
  /** Folder of the ffmpeg to give yt-dlp; `null` lets yt-dlp look for its own. */
  readonly ffmpegDir: string | null | (() => string | null);
  /**
   * Called after changes with the whole list. What the user does (adding, canceling, retrying,
   * removing…) is emitted at once. What happens on its own (progress, downloads starting and
   * finishing) is coalesced, at most ~5 times per second: yt-dlp reports its progress many times a
   * second, faster than the window needs it.
   */
  readonly onChange: (items: readonly DownloadItem[]) => void;
  /** Where yt-dlp runs, and with what (see `ytDlpEnvironment`); the app's own otherwise. */
  readonly workspace?: YtDlpWorkspace;
  /**
   * The encoding of what yt-dlp does not write in UTF-8 (see `systemEncoding`), asked when each
   * run of a download starts; `null` when there is none, or it is not known yet.
   */
  readonly fallbackEncoding?: () => string | null;
  /** Replaced in tests. */
  readonly run?: typeof runYtDlp;
  /** The system, for what a failure tells the user to do; this one otherwise. */
  readonly platform?: NodeJS.Platform;
}

interface Entry {
  item: DownloadItem;
  /** As `add` was given them: a retry downloads the same way. */
  readonly options: DownloadOptions;
  /** What its runs saved so far, in order. */
  files: readonly string[];
  removed: boolean;
}

interface Run {
  readonly entry: Entry;
  readonly controller: AbortController;
  /**
   * Where yt-dlp notes the videos this download saved (`--download-archive`), from one of its runs
   * to the next: run again, it leaves them out, whatever name and format it would now give them.
   * The name of a file of its own in yt-dlp's working folder, where yt-dlp runs: a name alone holds
   * nothing yt-dlp would expand, as it does a `%VAR%` in a path. `null` without that folder.
   */
  readonly archive: string | null;
  /** Kills yt-dlp and deletes its partial files synchronously while it runs (see `abortNow`). */
  killNow: (() => void) | null;
}

/**
 * The download list and its downloads, which run one at a time, in the order they were queued,
 * each in one yt-dlp run (a playlist downloads all its videos in it). When that run fails in a way
 * Video Tool recognizes, the download is run again by itself, otherwise (see `recovery.ts`), up to
 * three runs in all. The list lives as long as the app runs; the renderer sees it through
 * `onChange`.
 */
export class DownloadQueue {
  private readonly options: DownloadQueueOptions;
  private readonly runYtDlp: typeof runYtDlp;
  private readonly platform: NodeJS.Platform;
  private entries: Entry[] = [];
  private readonly byId = new Map<string, Entry>();
  /** Ids of queued downloads, in the order they run. */
  private pending: string[] = [];
  private running: Run | null = null;
  /** The run in progress, which `dispose` waits for. */
  private readonly tasks = new Set<Promise<void>>();
  private emitTimer: ReturnType<typeof setTimeout> | null = null;
  private lastEmit = Number.NEGATIVE_INFINITY;
  private disposed = false;

  constructor(options: DownloadQueueOptions) {
    this.options = options;
    this.runYtDlp = options.run ?? runYtDlp;
    this.platform = options.platform ?? process.platform;
  }

  list(): readonly DownloadItem[] {
    return this.entries.map((entry) => entry.item);
  }

  /** `url` already normalized, `folder` resolved and existing. Starts it when nothing runs. */
  add(url: string, options: DownloadOptions, folder: string): DownloadItem {
    const entry: Entry = {
      item: {
        id: randomUUID(),
        url,
        folder,
        title: null,
        notes: [],
        state: { kind: 'queued' },
      },
      options,
      files: [],
      removed: false,
    };
    this.entries.push(entry);
    this.byId.set(entry.item.id, entry);
    this.pending.push(entry.item.id);
    this.emit();
    this.next();
    return entry.item;
  }

  /**
   * Cancels the given queued or running downloads, or all (`null`). Queued ones are canceled at
   * once; the running one once yt-dlp has exited and its partial files are deleted.
   */
  cancel(ids: readonly string[] | null): void {
    const targets = ids === null ? null : new Set(ids);
    let changed = false;
    for (const entry of this.entries) {
      if (targets !== null && !targets.has(entry.item.id)) {
        continue;
      }
      if (entry.item.state.kind === 'queued') {
        entry.item = { ...entry.item, state: { kind: 'canceled' } };
        changed = true;
      } else if (this.running?.entry === entry) {
        this.running.controller.abort();
      }
    }
    if (changed) {
      this.pending = this.pending.filter((id) => this.byId.get(id)?.item.state.kind === 'queued');
      this.emit();
    }
  }

  /** Failed or canceled ones only; others are ignored. They join the end of the queue, in list order. */
  retry(ids: readonly string[]): void {
    const targets = new Set(ids);
    let changed = false;
    for (const entry of this.entries) {
      if (targets.has(entry.item.id) && RETRYABLE.includes(entry.item.state.kind)) {
        entry.files = [];
        entry.item = { ...entry.item, notes: [], state: { kind: 'queued' } };
        this.pending.push(entry.item.id);
        changed = true;
      }
    }
    if (changed) {
      this.emit();
      this.next();
    }
  }

  /** Removes downloads; a queued one is unqueued, a running one canceled first. Files stay. */
  remove(ids: readonly string[]): void {
    const targets = new Set(ids);
    const removed = this.entries.filter((entry) => targets.has(entry.item.id));
    if (removed.length === 0) {
      return;
    }
    for (const entry of removed) {
      entry.removed = true;
      this.byId.delete(entry.item.id);
      if (this.running?.entry === entry) {
        this.running.controller.abort();
      }
    }
    this.entries = this.entries.filter((entry) => !entry.removed);
    this.pending = this.pending.filter((id) => this.byId.has(id));
    this.emit();
  }

  /** `all` (canceling what runs or waits) or `finished` (done, failed, canceled). */
  clear(scope: ClearScope): void {
    this.remove(
      this.entries
        .filter((entry) => scope === 'all' || FINISHED.includes(entry.item.state.kind))
        .map((entry) => entry.item.id),
    );
  }

  /** The first file saved; `null` when none (yet), or unknown id. */
  firstFile(id: string): string | null {
    return this.byId.get(id)?.files[0] ?? null;
  }

  /** The folder of a download; `null` for an unknown id. */
  folderOf(id: string): string | null {
    return this.byId.get(id)?.item.folder ?? null;
  }

  /** Queued or running downloads. */
  busy(): boolean {
    return this.entries.some(
      ({ item }) => item.state.kind === 'queued' || item.state.kind === 'running',
    );
  }

  /** Cancels everything and resolves once yt-dlp is gone and partial files are deleted. */
  async dispose(): Promise<void> {
    this.disposed = true;
    this.cancel(null);
    await Promise.allSettled([...this.tasks]);
    if (this.emitTimer !== null) {
      clearTimeout(this.emitTimer);
      this.emitTimer = null;
    }
  }

  /**
   * Kills yt-dlp at once, blocking (Windows session end), and deletes the partial files
   * synchronously: Windows ending the session (shutdown, restart, sign-out) ends the process right
   * after the event, before anything asynchronous could run. Nothing else starts afterwards; states
   * are left as they are.
   */
  abortNow(): void {
    this.disposed = true;
    const run = this.running;
    if (run === null) {
      return;
    }
    run.killNow?.();
    // Should the process live on, the run settles as canceled.
    run.controller.abort();
  }

  /** Starts the next queued download, unless one is running. */
  private next(): void {
    while (this.running === null && !this.disposed) {
      const id = this.pending.shift();
      if (id === undefined) {
        return;
      }
      const entry = this.byId.get(id);
      if (entry?.item.state.kind !== 'queued') {
        continue;
      }
      // Asked now rather than when it was queued: yt-dlp may have been installed, or updated, since.
      const ytDlp = this.options.ytDlp();
      if (ytDlp === null) {
        this.update(entry, {
          ...entry.item,
          state: { kind: 'failed', message: YT_DLP_MISSING, files: [] },
        });
        continue;
      }
      const run: Run = {
        entry,
        controller: new AbortController(),
        archive: this.options.workspace === undefined ? null : `saved-${randomUUID()}.txt`,
        killNow: null,
      };
      this.running = run;
      entry.item = { ...entry.item, state: STARTING };
      this.emitSoon();
      this.track(
        this.process(run, ytDlp).finally(() => {
          this.running = null;
          this.next();
        }),
      );
    }
  }

  private async process(run: Run, ytDlp: string): Promise<void> {
    const { entry } = run;
    const state = await this.download(run, ytDlp);
    const workDir = this.options.workspace?.cwd;
    if (run.archive !== null && workDir !== undefined) {
      const archive = path.join(workDir, run.archive);
      // Left behind, it is deleted with the rest of the working folder at the next launch.
      void rm(archive, { force: true }).catch((error: unknown) => {
        log.warn(`Cannot delete ${archive}:`, errorMessage(error));
      });
    }
    if (state.kind === 'done' || state.kind === 'failed') {
      entry.files = state.files;
    }
    // One that failed tells what was tried in its message instead.
    const notes = state.kind === 'done' ? entry.item.notes : [];
    this.update(entry, { ...entry.item, notes, state });
  }

  /**
   * Runs yt-dlp for an entry: as it was asked first, then again for each failure Video Tool knows
   * another way around, each way once (see `recoveryFor`). The entry's notes say what was changed
   * while the next run goes. Resolves to where the download stands in the end: when its last run
   * fails too, the message tells how each run ended.
   */
  private async download(run: Run, ytDlp: string): Promise<DownloadState> {
    const { entry, controller } = run;
    const recoveries: DownloadRecovery[] = [];
    const failures: DownloadFailure[] = [];
    for (;;) {
      try {
        const { files } = await this.attempt(run, ytDlp, recoveries);
        return { kind: 'done', files: merged(entry.files, files) };
      } catch (error) {
        if (!(error instanceof YtDlpError) || controller.signal.aborted) {
          return stateAfter(error, controller.signal, entry.files);
        }
        entry.files = merged(entry.files, error.files);
        // A run without the cookies cannot fail for them.
        const cookiesFrom = recoveries.includes('no-cookies') ? null : entry.options.cookiesFrom;
        const failure = classifyFailure(error.message, cookiesFrom);
        failures.push(failure);
        const plan = recoveryFor(failure, recoveries);
        if (plan === null) {
          const message = failureMessage(failures, entry.options.cookiesFrom, this.platform);
          return { kind: 'failed', message, files: entry.files };
        }
        log.info(`yt-dlp failed (${failure.message}): running it again, ${plan.recovery}.`);
        recoveries.push(plan.recovery);
        this.update(entry, {
          ...entry.item,
          notes: [...entry.item.notes, plan.note],
          state: STARTING,
        });
      }
    }
  }

  /**
   * One run of yt-dlp for an entry, with its options but for `recoveries` (see `downloadArgs`), and
   * the archive of what its earlier runs saved.
   */
  private attempt(
    run: Run,
    ytDlp: string,
    recoveries: readonly DownloadRecovery[],
  ): ReturnType<typeof runYtDlp> {
    const { entry, controller } = run;
    const { url, folder } = entry.item;
    const ffmpegDir =
      typeof this.options.ffmpegDir === 'function'
        ? this.options.ffmpegDir()
        : this.options.ffmpegDir;
    const args = [
      ...machineArgs(ffmpegDir),
      ...(run.archive === null ? [] : ['--download-archive', run.archive]),
      ...downloadArgs(entry.options, folder, path.sep, recoveries),
      url,
    ];
    return this.runYtDlp(ytDlp, args, {
      signal: controller.signal,
      onEvent: (event) => {
        this.event(entry, event);
      },
      onKillNow: (killNow) => {
        run.killNow = killNow;
      },
      ...(this.options.workspace === undefined
        ? {}
        : { cwd: this.options.workspace.cwd, env: this.options.workspace.env }),
      fallbackEncoding: this.options.fallbackEncoding?.() ?? null,
    });
  }

  /** What yt-dlp says, on the running download's item. */
  private event(entry: Entry, event: YtDlpEvent): void {
    const { state } = entry.item;
    if (entry.removed || state.kind !== 'running') {
      return;
    }
    switch (event.type) {
      case 'info':
        // A video starts: the only one, or the next of the playlist.
        this.update(entry, {
          ...entry.item,
          title: event.title ?? entry.item.title,
          state: {
            ...state,
            phase: 'starting',
            progress: null,
            speed: null,
            etaSec: null,
            entry:
              event.index === null || event.count === null
                ? null
                : { index: event.index, count: event.count },
          },
        });
        break;
      case 'progress':
        if (event.status === 'downloading' || event.status === 'finished') {
          this.update(entry, {
            ...entry.item,
            state: {
              ...state,
              phase: 'downloading',
              progress: fractionOf(event),
              speed: event.speed,
              etaSec: event.etaSec,
            },
          });
        }
        break;
      case 'processing':
        if (event.status === 'started' || event.status === 'processing') {
          this.update(entry, {
            ...entry.item,
            state: { ...state, phase: 'processing', progress: null, speed: null, etaSec: null },
          });
        }
        break;
      case 'file':
        if (!entry.files.includes(event.path)) {
          entry.files = [...entry.files, event.path];
        }
        break;
      case 'subtitles':
        // The runner keeps them; the list shows the videos.
        break;
    }
  }

  /** Replaces an item, unless it was removed meanwhile; the change goes out with the next emission. */
  private update(entry: Entry, item: DownloadItem): void {
    if (!entry.removed) {
      entry.item = item;
      this.emitSoon();
    }
  }

  private track(task: Promise<void>): void {
    this.tasks.add(task);
    void task.finally(() => this.tasks.delete(task));
  }

  /** Emits at once, with whatever was waiting to go out. */
  private emit(): void {
    if (this.emitTimer !== null) {
      clearTimeout(this.emitTimer);
      this.emitTimer = null;
    }
    this.lastEmit = performance.now();
    this.options.onChange(this.list());
  }

  /** Emits now if the last emission is old enough, else once it is. */
  private emitSoon(): void {
    if (this.emitTimer !== null) {
      return;
    }
    const wait = this.lastEmit + EMIT_INTERVAL_MS - performance.now();
    if (wait <= 0) {
      this.emit();
      return;
    }
    this.emitTimer = setTimeout(() => {
      this.emitTimer = null;
      this.emit();
    }, wait);
  }
}

/** How much of the file is downloaded, 0 to 1; `null` while its size is unknown. */
function fractionOf(event: Extract<YtDlpEvent, { type: 'progress' }>): number | null {
  const { downloadedBytes, totalBytes } = event;
  if (downloadedBytes === null || totalBytes === null || totalBytes <= 0) {
    return event.status === 'finished' ? 1 : null;
  }
  return Math.min(1, Math.max(0, downloadedBytes / totalBytes));
}

/** `files`, then those of `more` that are not among them: what several runs saved, once each. */
function merged(files: readonly string[], more: readonly string[]): readonly string[] {
  const added = more.filter((file) => !files.includes(file));
  return added.length === 0 ? files : [...files, ...added];
}

/** Where a download stands after its run threw; `files`: what it saved before. */
function stateAfter(error: unknown, signal: AbortSignal, files: readonly string[]): DownloadState {
  if (error instanceof CanceledError || signal.aborted) {
    return { kind: 'canceled' };
  }
  if (error instanceof YtDlpError) {
    return { kind: 'failed', message: error.message, files: error.files };
  }
  log.error('Download failed:', error);
  return { kind: 'failed', message: `Something went wrong: ${errorMessage(error)}`, files };
}
