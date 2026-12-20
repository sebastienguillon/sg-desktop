import { downloadArgs } from '@shared/download';
import type { DownloadItem, DownloadOptions, DownloadRecovery } from '@shared/model';
import { DEFAULT_DOWNLOAD_OPTIONS } from '@shared/model';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CanceledError } from '../media/runner';
import type { DownloadQueueOptions } from './download-queue';
import { DownloadQueue } from './download-queue';
import type { FakeStep } from './testing/fake-yt-dlp';
import { FAKE_STEPS_VARIABLE } from './testing/fake-yt-dlp';
import type { YtDlpEvent, YtDlpRunOptions, YtDlpRunResult } from './yt-dlp-runner';
import { machineArgs, runYtDlp, YtDlpError } from './yt-dlp-runner';

const YT_DLP = path.resolve('bin', 'yt-dlp');
const FFMPEG_DIR = path.resolve('ffmpeg', 'bin');
const FOLDER = path.resolve('Videos');
const URLS = ['a', 'b', 'c'].map((id) => `https://example.com/watch?v=${id}`);
const FAKE = fileURLToPath(new URL('testing/fake-yt-dlp.ts', import.meta.url));

/**
 * YouTube's check as yt-dlp 2026.11.23 ends on it, with what it adds for its own options, and its
 * typographic apostrophe whole, as yt-dlp writes it once asked for UTF-8 (see `machineArgs`).
 */
const BOT_CHECK =
  '[youtube] a: Sign in to confirm you’re not a bot. This helps protect our community. Use --cookies-from-browser or --cookies for the authentication. See  https://github.com/yt-dlp/yt-dlp/wiki/FAQ#how-do-i-pass-cookies-to-yt-dlp  for how to manually pass cookies. Also see  https://github.com/yt-dlp/yt-dlp/wiki/Extractors#exporting-youtube-cookies  for tips on effectively exporting YouTube cookies';
/** What yt-dlp ends on when the browser is open, whichever browser made from Chrome it is. */
const COOKIES_LOCKED =
  'Could not copy Chrome cookie database. See  https://github.com/yt-dlp/yt-dlp/issues/7271  for more info';
const NOT_EMBEDDABLE =
  '[youtube] a: Video unavailable. Playback on other websites has been disabled by the video owner';
const WITHOUT_COOKIES = 'Without Chrome’s cookies: Chrome keeps them locked while it is open.';
const AS_EMBEDDED_PLAYER =
  'As YouTube’s embedded player, because YouTube asked to sign in: the quality may be lower.';

interface FakeRun {
  readonly file: string;
  readonly args: readonly string[];
  readonly options: YtDlpRunOptions;
  readonly emit: (event: YtDlpEvent) => void;
  readonly finish: (files: readonly string[]) => void;
  readonly fail: (error: Error) => void;
}

/** Runs that end when the test says, or when aborted. */
function controlRuns() {
  const runs: FakeRun[] = [];
  const run = vi.fn(
    (file: string, args: readonly string[], options: YtDlpRunOptions) =>
      new Promise<YtDlpRunResult>((resolve, reject) => {
        options.signal.addEventListener('abort', () => {
          reject(new CanceledError());
        });
        runs.push({
          file,
          args,
          options,
          emit: options.onEvent,
          finish: (files) => {
            resolve({ files });
          },
          fail: reject,
        });
      }),
  );
  return { runs, run };
}

/** A queue whose changes are recorded. */
function createQueue(options: Partial<DownloadQueueOptions> = {}) {
  const changes: (readonly DownloadItem[])[] = [];
  const control = controlRuns();
  const queue = new DownloadQueue({
    ytDlp: () => YT_DLP,
    ffmpegDir: FFMPEG_DIR,
    run: control.run,
    platform: 'win32',
    ...options,
    onChange: (items) => {
      changes.push(items);
    },
  });
  return { queue, changes, ...control };
}

const kinds = (items: readonly DownloadItem[]) => items.map((item) => item.state.kind);

/** Lets pending promise callbacks run. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

function progress(patch: Partial<Extract<YtDlpEvent, { type: 'progress' }>>): YtDlpEvent {
  return {
    type: 'progress',
    status: 'downloading',
    downloadedBytes: null,
    totalBytes: null,
    speed: null,
    etaSec: null,
    tmpFile: null,
    file: null,
    ...patch,
  };
}

const RUNNING = {
  kind: 'running',
  phase: 'starting',
  progress: null,
  speed: null,
  etaSec: null,
  entry: null,
} as const;

describe('DownloadQueue', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('downloads one link at a time, in the order added, with the options each was added with', async () => {
    const { queue, changes, runs } = createQueue();
    const mp4: DownloadOptions = { ...DEFAULT_DOWNLOAD_OPTIONS, container: 'mp4' };
    const items = [
      queue.add(URLS[0]!, DEFAULT_DOWNLOAD_OPTIONS, FOLDER),
      queue.add(URLS[1]!, mp4, path.join(FOLDER, 'Other')),
      queue.add(URLS[2]!, DEFAULT_DOWNLOAD_OPTIONS, FOLDER),
    ];
    expect(items[0]).toMatchObject({
      url: URLS[0],
      folder: FOLDER,
      title: null,
      notes: [],
      state: RUNNING,
    });
    expect(items[1]).toMatchObject({ url: URLS[1], state: { kind: 'queued' } });
    expect(kinds(queue.list())).toEqual(['running', 'queued', 'queued']);
    expect(queue.busy()).toBe(true);
    expect(runs).toHaveLength(1);
    expect(runs[0]?.file).toBe(YT_DLP);
    expect(runs[0]?.args).toEqual([
      ...machineArgs(FFMPEG_DIR),
      ...downloadArgs(DEFAULT_DOWNLOAD_OPTIONS, FOLDER, path.sep),
      URLS[0],
    ]);
    for (const index of [0, 1, 2]) {
      runs[index]?.finish([path.join(FOLDER, `${String(index)}.mp4`)]);
      await settle();
    }
    expect(runs[1]?.args).toEqual([
      ...machineArgs(FFMPEG_DIR),
      ...downloadArgs(mp4, path.join(FOLDER, 'Other'), path.sep),
      URLS[1],
    ]);
    expect(queue.list().map((item) => item.state)).toEqual(
      [0, 1, 2].map((index) => ({
        kind: 'done',
        files: [path.join(FOLDER, `${String(index)}.mp4`)],
      })),
    );
    expect(
      changes.every((list) => kinds(list).filter((kind) => kind === 'running').length <= 1),
    ).toBe(true);
    expect(queue.busy()).toBe(false);
  });

  it('lets yt-dlp look for its own ffmpeg when Video Tool found none, and reads lazy ffmpegDir', () => {
    const { queue, runs } = createQueue({ ffmpegDir: null });
    queue.add(URLS[0]!, DEFAULT_DOWNLOAD_OPTIONS, FOLDER);
    expect(runs[0]?.args).toEqual([
      ...machineArgs(null),
      ...downloadArgs(DEFAULT_DOWNLOAD_OPTIONS, FOLDER, path.sep),
      URLS[0],
    ]);

    let currentDir: string | null = null;
    const lazy = createQueue({ ffmpegDir: () => currentDir });
    currentDir = FFMPEG_DIR;
    lazy.queue.add(URLS[0]!, DEFAULT_DOWNLOAD_OPTIONS, FOLDER);
    expect(lazy.runs[0]?.args).toEqual([
      ...machineArgs(FFMPEG_DIR),
      ...downloadArgs(DEFAULT_DOWNLOAD_OPTIONS, FOLDER, path.sep),
      URLS[0],
    ]);
  });

  it('gives each run the encoding of what yt-dlp does not write in UTF-8, asked when it starts', async () => {
    // Read in the background: not known yet when the first download starts.
    let encoding: string | null = null;
    const { queue, runs } = createQueue({ fallbackEncoding: () => encoding });
    queue.add(URLS[0]!, DEFAULT_DOWNLOAD_OPTIONS, FOLDER);
    queue.add(URLS[1]!, DEFAULT_DOWNLOAD_OPTIONS, FOLDER);
    expect(runs[0]?.options.fallbackEncoding).toBeNull();
    encoding = 'windows-1252';
    // The same download, run again by itself, asks again: it is known by then.
    runs[0]?.fail(new YtDlpError(BOT_CHECK, []));
    await settle();
    expect(runs[1]?.args).toContain(URLS[0]);
    expect(runs[1]?.options.fallbackEncoding).toBe('windows-1252');
    runs[1]?.finish([]);
    await settle();
    // And so does the next download.
    expect(runs[2]?.args).toContain(URLS[1]);
    expect(runs[2]?.options.fallbackEncoding).toBe('windows-1252');
    // Without the option, there is none.
    const plain = createQueue();
    plain.queue.add(URLS[0]!, DEFAULT_DOWNLOAD_OPTIONS, FOLDER);
    expect(plain.runs[0]?.options.fallbackEncoding).toBeNull();
  });

  it('follows what yt-dlp says on the item', async () => {
    const { queue, runs } = createQueue();
    const { id } = queue.add(URLS[0]!, DEFAULT_DOWNLOAD_OPTIONS, FOLDER);
    const run = runs[0]!;
    const state = () => queue.list()[0]?.state;
    run.emit({ type: 'info', title: 'Vidéo 日本', index: 1, count: 2 });
    expect(queue.list()[0]?.title).toBe('Vidéo 日本');
    expect(state()).toEqual({ ...RUNNING, entry: { index: 1, count: 2 } });
    run.emit(progress({ downloadedBytes: 50, totalBytes: 200, speed: 1000, etaSec: 3 }));
    expect(state()).toEqual({
      kind: 'running',
      phase: 'downloading',
      progress: 0.25,
      speed: 1000,
      etaSec: 3,
      entry: { index: 1, count: 2 },
    });
    // Without a size, the progress is unknown.
    run.emit(progress({ downloadedBytes: 50, speed: 1000 }));
    expect(state()).toMatchObject({ phase: 'downloading', progress: null, speed: 1000 });
    run.emit(progress({ status: 'finished', downloadedBytes: 200, totalBytes: 200 }));
    expect(state()).toMatchObject({ phase: 'downloading', progress: 1, etaSec: null });
    run.emit(progress({ status: 'error' }));
    expect(state()).toMatchObject({ phase: 'downloading', progress: 1 });
    run.emit({ type: 'processing', postprocessor: 'Merger', status: 'started', file: null });
    expect(state()).toEqual({
      kind: 'running',
      phase: 'processing',
      progress: null,
      speed: null,
      etaSec: null,
      entry: { index: 1, count: 2 },
    });
    run.emit({ type: 'processing', postprocessor: 'Merger', status: 'finished', file: null });
    expect(state()).toMatchObject({ phase: 'processing' });
    expect(queue.firstFile(id)).toBeNull();
    const first = path.join(FOLDER, 'Vidéo 日本.webm');
    run.emit({ type: 'file', path: first });
    run.emit({ type: 'file', path: first });
    expect(queue.firstFile(id)).toBe(first);
    // The next video of the playlist; a title yt-dlp does not know leaves the last one.
    run.emit({ type: 'info', title: null, index: 2, count: 2 });
    expect(queue.list()[0]?.title).toBe('Vidéo 日本');
    expect(state()).toEqual({ ...RUNNING, entry: { index: 2, count: 2 } });
    run.emit({ type: 'info', title: 'Single', index: null, count: 2 });
    expect(state()).toEqual(RUNNING);
    const second = path.join(FOLDER, 'Single.mp4');
    run.finish([first, second]);
    await settle();
    expect(queue.list()[0]).toMatchObject({
      title: 'Single',
      state: { kind: 'done', files: [first, second] },
    });
    expect(queue.firstFile(id)).toBe(first);
    expect(queue.folderOf(id)).toBe(FOLDER);
    // Once finished, what a late event would say is ignored.
    run.emit(progress({ downloadedBytes: 1, totalBytes: 2 }));
    expect(state()).toEqual({ kind: 'done', files: [first, second] });
  });

  it('reports failures with their message and the files saved before', async () => {
    const { queue, runs } = createQueue();
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const saved = path.join(FOLDER, '1.mp4');
    queue.add(URLS[0]!, DEFAULT_DOWNLOAD_OPTIONS, FOLDER);
    queue.add(URLS[1]!, DEFAULT_DOWNLOAD_OPTIONS, FOLDER);
    runs[0]?.fail(new YtDlpError('[youtube] b: Video unavailable', [saved]));
    await settle();
    runs[1]?.emit({ type: 'file', path: saved });
    runs[1]?.fail(new Error('Boom'));
    await settle();
    expect(queue.list().map((item) => item.state)).toEqual([
      { kind: 'failed', message: '[youtube] b: Video unavailable', files: [saved] },
      { kind: 'failed', message: 'Something went wrong: Boom', files: [saved] },
    ]);
    expect(queue.firstFile(queue.list()[0]!.id)).toBe(saved);
    // Neither is a failure Video Tool knows a way around: each ran once.
    expect(runs).toHaveLength(2);
    expect(queue.list().map((item) => item.notes)).toEqual([[], []]);
  });

  it('runs a download again as YouTube’s embedded player when YouTube asks to confirm it is not a bot', async () => {
    const { queue, runs } = createQueue();
    const item = () => queue.list()[0];
    queue.add(URLS[0]!, DEFAULT_DOWNLOAD_OPTIONS, FOLDER);
    queue.add(URLS[1]!, DEFAULT_DOWNLOAD_OPTIONS, FOLDER);
    runs[0]?.emit({ type: 'info', title: 'First', index: null, count: null });
    runs[0]?.emit(progress({ downloadedBytes: 1, totalBytes: 2 }));
    runs[0]?.fail(new YtDlpError(BOT_CHECK, []));
    await settle();
    // The same download goes on, before the next one, and says what changed.
    expect(runs).toHaveLength(2);
    expect(kinds(queue.list())).toEqual(['running', 'queued']);
    expect(item()).toMatchObject({ title: 'First', notes: [AS_EMBEDDED_PLAYER], state: RUNNING });
    expect(runs[1]?.args).toEqual([
      ...machineArgs(FFMPEG_DIR),
      ...downloadArgs(DEFAULT_DOWNLOAD_OPTIONS, FOLDER, path.sep, ['embedded-player']),
      URLS[0],
    ]);
    expect(runs[1]?.args).toContain('youtube:player_client=web_embedded');
    const saved = path.join(FOLDER, 'First.mp4');
    runs[1]?.emit(progress({ downloadedBytes: 1, totalBytes: 4 }));
    expect(item()?.state).toMatchObject({ phase: 'downloading', progress: 0.25 });
    runs[1]?.finish([saved]);
    await settle();
    expect(item()).toMatchObject({
      notes: [AS_EMBEDDED_PLAYER],
      state: { kind: 'done', files: [saved] },
    });
    // The next download runs as asked: the check may be over.
    expect(runs).toHaveLength(3);
    expect(runs[2]?.args).toEqual([
      ...machineArgs(FFMPEG_DIR),
      ...downloadArgs(DEFAULT_DOWNLOAD_OPTIONS, FOLDER, path.sep),
      URLS[1],
    ]);
  });

  it('leaves out the cookies yt-dlp cannot read, then goes around the bot check too', async () => {
    const { queue, runs } = createQueue();
    const chrome: DownloadOptions = { ...DEFAULT_DOWNLOAD_OPTIONS, cookiesFrom: 'chrome' };
    const item = () => queue.list()[0];
    const args = (...recoveries: DownloadRecovery[]) => [
      ...machineArgs(FFMPEG_DIR),
      ...downloadArgs(chrome, FOLDER, path.sep, recoveries),
      URLS[0],
    ];
    queue.add(URLS[0]!, chrome, FOLDER);
    expect(runs[0]?.args).toEqual(args());
    expect(runs[0]?.args).toContain('--cookies-from-browser');
    runs[0]?.fail(new YtDlpError(COOKIES_LOCKED, []));
    await settle();
    expect(item()).toMatchObject({ notes: [WITHOUT_COOKIES], state: RUNNING });
    expect(runs[1]?.args).toEqual(args('no-cookies'));
    expect(runs[1]?.args).not.toContain('--cookies-from-browser');
    runs[1]?.fail(new YtDlpError(BOT_CHECK, []));
    await settle();
    expect(item()).toMatchObject({ notes: [WITHOUT_COOKIES, AS_EMBEDDED_PLAYER], state: RUNNING });
    expect(runs[2]?.args).toEqual(args('no-cookies', 'embedded-player'));
    const saved = path.join(FOLDER, 'a.mp4');
    runs[2]?.finish([saved]);
    await settle();
    expect(runs).toHaveLength(3);
    expect(item()).toMatchObject({
      notes: [WITHOUT_COOKIES, AS_EMBEDDED_PLAYER],
      state: { kind: 'done', files: [saved] },
    });
  });

  it('says how each run ended once the last one fails too, keeping what they saved', async () => {
    const { queue, runs } = createQueue();
    const chrome: DownloadOptions = { ...DEFAULT_DOWNLOAD_OPTIONS, cookiesFrom: 'chrome' };
    const [first, second] = ['1.mp4', '2.mp4'].map((name) => path.join(FOLDER, name));
    const { id } = queue.add(URLS[0]!, chrome, FOLDER);
    runs[0]?.fail(new YtDlpError(COOKIES_LOCKED, []));
    await settle();
    // A playlist: its first video is saved before the check comes.
    runs[1]?.emit({ type: 'file', path: first! });
    runs[1]?.fail(new YtDlpError(BOT_CHECK, [first!]));
    await settle();
    // yt-dlp names a video already there again, then saves the next one.
    runs[2]?.emit({ type: 'file', path: first! });
    runs[2]?.emit({ type: 'file', path: second! });
    runs[2]?.fail(new YtDlpError(NOT_EMBEDDABLE, [first!, second!]));
    await settle();
    expect(runs).toHaveLength(3);
    expect(queue.list()[0]).toMatchObject({
      notes: [],
      state: {
        kind: 'failed',
        message:
          'Cannot read Chrome’s cookies: Chrome keeps them locked while it is open. Without them, YouTube asks to sign in to confirm that you are not a bot. As its embedded player: [youtube] a: Video unavailable. Playback on other websites has been disabled by the video owner. Choose Firefox in Cookies: on Windows, Chrome also encrypts its cookies in a way yt-dlp cannot read, even once it is closed.',
        files: [first, second],
      },
    });
    expect(queue.firstFile(id)).toBe(first);
    // Retry starts over, as the download was asked: Chrome may be closed by now.
    queue.retry([id]);
    expect(queue.list()[0]).toMatchObject({ notes: [], state: RUNNING });
    expect(runs[3]?.args).toEqual(runs[0]?.args);
  });

  it('has yt-dlp note what a download saved, so that its next run does not save it again', async () => {
    const workDir = path.resolve('yt-dlp-work');
    const { queue, runs } = createQueue({ workspace: { cwd: workDir, env: { TEMP: workDir } } });
    const archiveOf = (index: number): string => {
      const args = runs[index]?.args ?? [];
      return args[args.indexOf('--download-archive') + 1] ?? '';
    };
    const { id } = queue.add(URLS[0]!, DEFAULT_DOWNLOAD_OPTIONS, FOLDER);
    queue.add(URLS[1]!, DEFAULT_DOWNLOAD_OPTIONS, FOLDER);
    // A name alone: yt-dlp runs in its working folder.
    const archive = archiveOf(0);
    expect(archive).toMatch(/^saved-[\w-]+\.txt$/);
    expect(runs[0]?.args).toEqual([
      ...machineArgs(FFMPEG_DIR),
      ...['--download-archive', archive],
      ...downloadArgs(DEFAULT_DOWNLOAD_OPTIONS, FOLDER, path.sep),
      URLS[0],
    ]);
    expect(runs[0]?.options).toMatchObject({ cwd: workDir, env: { TEMP: workDir } });
    // The first videos of a playlist are saved, then the check comes.
    const first = path.join(FOLDER, '1.webm');
    runs[0]?.emit({ type: 'file', path: first });
    runs[0]?.fail(new YtDlpError(BOT_CHECK, [first]));
    await settle();
    // The same archive: yt-dlp leaves those out, which the embedded player would save as MP4.
    expect(archiveOf(1)).toBe(archive);
    const second = path.join(FOLDER, '2.mp4');
    runs[1]?.finish([second]);
    await settle();
    expect(queue.list()[0]?.state).toEqual({ kind: 'done', files: [first, second] });
    // Another download, and the same one asked for again, start from nothing.
    expect(archiveOf(2)).not.toBe(archive);
    runs[2]?.fail(new YtDlpError('Nope.', []));
    await settle();
    queue.retry([id, queue.list()[1]!.id]);
    expect(archiveOf(3)).not.toBe(archiveOf(2));
    expect(archiveOf(3)).not.toBe(archive);
  });

  it('tries the embedded player once: a check that comes again fails the download', async () => {
    const { queue, runs } = createQueue({ platform: 'linux' });
    queue.add(URLS[0]!, DEFAULT_DOWNLOAD_OPTIONS, FOLDER);
    runs[0]?.fail(new YtDlpError(BOT_CHECK, []));
    await settle();
    runs[1]?.fail(new YtDlpError(BOT_CHECK, []));
    await settle();
    expect(runs).toHaveLength(2);
    expect(queue.list()[0]?.state).toEqual({
      kind: 'failed',
      message:
        'Cannot download from YouTube without signing in: it asks to confirm that you are not a bot. Its embedded player is asked the same. Try again later, or on another network, or choose in Cookies a browser signed in to YouTube.',
      files: [],
    });
  });

  it('runs nothing again for a download canceled or removed meanwhile', async () => {
    const { queue, runs } = createQueue();
    queue.add(URLS[0]!, DEFAULT_DOWNLOAD_OPTIONS, FOLDER);
    queue.add(URLS[1]!, DEFAULT_DOWNLOAD_OPTIONS, FOLDER);
    runs[0]?.fail(new YtDlpError(BOT_CHECK, []));
    await settle();
    expect(queue.list()[0]?.notes).toEqual([AS_EMBEDDED_PLAYER]);
    // Canceled while it runs again: no note is left on it.
    queue.cancel([queue.list()[0]!.id]);
    await settle();
    expect(queue.list()[0]).toMatchObject({ notes: [], state: { kind: 'canceled' } });
    // yt-dlp ends on the check just as the next download is removed.
    runs[2]?.fail(new YtDlpError(BOT_CHECK, []));
    queue.remove([queue.list()[1]!.id]);
    await settle();
    expect(runs).toHaveLength(3);
    expect(queue.busy()).toBe(false);
  });

  it('recognizes the bot check in what yt-dlp prints, and saves the video as the embedded player', async () => {
    const saved = path.join(FOLDER, 'Me at the zoo.mp4');
    const steps = (args: readonly string[]): FakeStep[] =>
      args.includes('--extractor-args')
        ? [
            { out: '[video-tool] info {"id": "a", "title": "Me at the zoo"}' },
            { out: `[video-tool] file ${JSON.stringify({ path: saved, subtitles: [] })}` },
          ]
        : [
            { err: 'WARNING: [youtube] No title found in player responses' },
            { err: `ERROR: ${BOT_CHECK}` },
            { exit: 1 },
          ];
    const commands: (readonly string[])[] = [];
    // The real runner, on a stand-in for yt-dlp that fails as it does when YouTube checks.
    const { queue } = createQueue({
      run: (_, args, options) => {
        commands.push(args);
        return runYtDlp(process.execPath, [FAKE, ...args], {
          ...options,
          env: { ...options.env, [FAKE_STEPS_VARIABLE]: JSON.stringify(steps(args)) },
        });
      },
    });
    queue.add(URLS[0]!, DEFAULT_DOWNLOAD_OPTIONS, FOLDER);
    await vi.waitFor(
      () => {
        expect(kinds(queue.list())).toEqual(['done']);
      },
      { timeout: 20_000 },
    );
    expect(queue.list()[0]).toMatchObject({
      title: 'Me at the zoo',
      notes: [AS_EMBEDDED_PLAYER],
      state: { kind: 'done', files: [saved] },
    });
    expect(commands.map((args) => args.includes('youtube:player_client=web_embedded'))).toEqual([
      false,
      true,
    ]);
  });

  it('fails downloads while yt-dlp is missing, asking for it at each start', async () => {
    const ytDlp = vi.fn<() => string | null>(() => null);
    const { queue, runs } = createQueue({ ytDlp });
    queue.add(URLS[0]!, DEFAULT_DOWNLOAD_OPTIONS, FOLDER);
    expect(queue.list()[0]?.state).toEqual({
      kind: 'failed',
      message: 'yt-dlp was not found: download it in Settings, or install it, then look again.',
      files: [],
    });
    expect(runs).toHaveLength(0);
    expect(queue.busy()).toBe(false);
    // Installed since.
    ytDlp.mockReturnValue(YT_DLP);
    queue.add(URLS[1]!, DEFAULT_DOWNLOAD_OPTIONS, FOLDER);
    expect(runs[0]?.file).toBe(YT_DLP);
    queue.retry([queue.list()[0]!.id]);
    expect(kinds(queue.list())).toEqual(['queued', 'running']);
    runs[0]?.finish([]);
    await settle();
    expect(runs).toHaveLength(2);
    expect(runs[1]?.args.at(-1)).toBe(URLS[0]);
    expect(ytDlp).toHaveBeenCalledTimes(3);
  });

  it('cancels queued downloads at once, the running one once yt-dlp has stopped', async () => {
    const { queue, runs } = createQueue();
    for (const url of URLS) {
      queue.add(url, DEFAULT_DOWNLOAD_OPTIONS, FOLDER);
    }
    const [, second] = queue.list();
    queue.cancel([second!.id]);
    expect(kinds(queue.list())).toEqual(['running', 'canceled', 'queued']);
    queue.cancel(null);
    expect(kinds(queue.list())).toEqual(['running', 'canceled', 'canceled']);
    expect(runs[0]?.options.signal.aborted).toBe(true);
    await settle();
    expect(kinds(queue.list())).toEqual(['canceled', 'canceled', 'canceled']);
    expect(runs).toHaveLength(1);
    expect(queue.busy()).toBe(false);
  });

  it('retries failed and canceled downloads only, at the end of the queue, as they were', async () => {
    const { queue, runs } = createQueue();
    const mkv: DownloadOptions = { ...DEFAULT_DOWNLOAD_OPTIONS, container: 'mkv' };
    queue.add(URLS[0]!, DEFAULT_DOWNLOAD_OPTIONS, FOLDER);
    queue.add(URLS[1]!, mkv, FOLDER);
    queue.add(URLS[2]!, DEFAULT_DOWNLOAD_OPTIONS, FOLDER);
    runs[0]?.emit({ type: 'info', title: 'First', index: null, count: null });
    runs[0]?.fail(new YtDlpError('Nope.', []));
    await settle();
    const ids = queue.list().map((item) => item.id);
    queue.cancel([ids[2]!]);
    runs[1]?.finish(['b.mkv']);
    await settle();
    expect(kinds(queue.list())).toEqual(['failed', 'done', 'canceled']);
    queue.retry([...ids, 'unknown']);
    expect(kinds(queue.list())).toEqual(['running', 'done', 'queued']);
    expect(queue.list()[0]?.title).toBe('First');
    expect(queue.list()[1]?.state).toEqual({ kind: 'done', files: ['b.mkv'] });
    expect(runs[2]?.args).toEqual(runs[0]?.args);
    runs[2]?.finish([]);
    await settle();
    expect(runs[3]?.args.at(-1)).toBe(URLS[2]);
    // Neither queued nor running ones are retried.
    queue.retry(ids);
    expect(runs).toHaveLength(4);
    expect(kinds(queue.list())).toEqual(['done', 'done', 'running']);
  });

  it('removes downloads, stopping the running one, then goes on', async () => {
    const { queue, changes, runs } = createQueue();
    for (const url of URLS) {
      queue.add(url, DEFAULT_DOWNLOAD_OPTIONS, FOLDER);
    }
    const [first, second, third] = queue.list();
    const before = changes.length;
    queue.remove([first!.id, third!.id, 'unknown']);
    expect(changes).toHaveLength(before + 1);
    expect(queue.list().map((item) => item.url)).toEqual([URLS[1]]);
    expect(runs[0]?.options.signal.aborted).toBe(true);
    // A late event of the removed download changes nothing.
    runs[0]?.emit({ type: 'info', title: 'Removed', index: null, count: null });
    await settle();
    expect(runs).toHaveLength(2);
    expect(runs[1]?.args.at(-1)).toBe(URLS[1]);
    expect(queue.firstFile(first!.id)).toBeNull();
    expect(queue.folderOf(first!.id)).toBeNull();
    expect(queue.folderOf(second!.id)).toBe(FOLDER);
    const count = changes.length;
    queue.remove([]);
    expect(changes).toHaveLength(count);
  });

  it('clears finished downloads, or all of them', async () => {
    const { queue, runs } = createQueue();
    for (const url of [...URLS, 'https://example.com/d']) {
      queue.add(url, DEFAULT_DOWNLOAD_OPTIONS, FOLDER);
    }
    runs[0]?.finish(['a.mp4']);
    await settle();
    runs[1]?.fail(new YtDlpError('Nope.', []));
    await settle();
    queue.cancel([queue.list()[3]!.id]);
    expect(kinds(queue.list())).toEqual(['done', 'failed', 'running', 'canceled']);
    queue.clear('finished');
    expect(queue.list().map((item) => item.url)).toEqual([URLS[2]]);
    queue.clear('all');
    expect(queue.list()).toEqual([]);
    expect(runs[2]?.options.signal.aborted).toBe(true);
    await settle();
    expect(queue.busy()).toBe(false);
  });

  it('emits progress at most five times a second, what the user does at once', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
    const { queue, changes, runs } = createQueue();
    queue.add(URLS[0]!, DEFAULT_DOWNLOAD_OPTIONS, FOLDER);
    // Queued at once; running with the next emission.
    expect(changes).toHaveLength(1);
    expect(kinds(changes[0]!)).toEqual(['queued']);
    await vi.advanceTimersByTimeAsync(200);
    expect(changes).toHaveLength(2);
    expect(changes[1]?.[0]?.state).toEqual(RUNNING);
    const before = changes.length;
    vi.advanceTimersByTime(500);
    for (let step = 1; step <= 10; step++) {
      runs[0]?.emit(progress({ downloadedBytes: step, totalBytes: 100 }));
    }
    expect(changes.length - before).toBe(1);
    expect(changes.at(-1)?.[0]?.state).toMatchObject({ progress: 0.01 });
    vi.advanceTimersByTime(199);
    expect(changes.length - before).toBe(1);
    vi.advanceTimersByTime(1);
    expect(changes.length - before).toBe(2);
    expect(changes.at(-1)?.[0]?.state).toMatchObject({ progress: 0.1 });
    runs[0]?.emit(progress({ downloadedBytes: 20, totalBytes: 100 }));
    runs[0]?.finish(['a.mp4']);
    await vi.advanceTimersByTimeAsync(0);
    expect(changes.length - before).toBe(2);
    await vi.advanceTimersByTimeAsync(200);
    expect(changes.length - before).toBe(3);
    expect(changes.at(-1)?.[0]?.state).toEqual({ kind: 'done', files: ['a.mp4'] });
    // Adding and removing are the user's: at once.
    const emitted = changes.length;
    queue.add(URLS[1]!, DEFAULT_DOWNLOAD_OPTIONS, FOLDER);
    expect(changes).toHaveLength(emitted + 1);
    queue.remove([queue.list()[0]!.id]);
    expect(changes).toHaveLength(emitted + 2);
    await queue.dispose();
  });

  it('kills yt-dlp synchronously when the app is about to end, starting nothing else', async () => {
    const { queue, runs } = createQueue();
    const killNow = vi.fn();
    queue.add(URLS[0]!, DEFAULT_DOWNLOAD_OPTIONS, FOLDER);
    queue.add(URLS[1]!, DEFAULT_DOWNLOAD_OPTIONS, FOLDER);
    runs[0]?.options.onKillNow?.(killNow);
    queue.abortNow();
    expect(killNow).toHaveBeenCalledOnce();
    expect(runs[0]?.options.signal.aborted).toBe(true);
    // States are left as they are: the process ends now.
    expect(kinds(queue.list())).toEqual(['running', 'queued']);
    await settle();
    expect(runs).toHaveLength(1);
    // Without a run, nothing to do.
    expect(() => {
      createQueue().queue.abortNow();
    }).not.toThrow();
  });

  it('cancels everything on dispose, and waits for yt-dlp to stop', async () => {
    const stopped = Promise.withResolvers<undefined>();
    const { queue } = createQueue({
      // A run that takes a while to stop, as yt-dlp deleting its partial files does.
      run: (_, __, options) =>
        new Promise<YtDlpRunResult>((_resolve, reject) => {
          options.signal.addEventListener('abort', () => {
            setTimeout(() => {
              stopped.resolve(undefined);
              reject(new CanceledError());
            }, 50);
          });
        }),
    });
    queue.add(URLS[0]!, DEFAULT_DOWNLOAD_OPTIONS, FOLDER);
    queue.add(URLS[1]!, DEFAULT_DOWNLOAD_OPTIONS, FOLDER);
    let disposed = false;
    const disposal = queue.dispose().then(() => {
      disposed = true;
    });
    await settle();
    expect(disposed).toBe(false);
    await stopped.promise;
    await disposal;
    expect(kinds(queue.list())).toEqual(['canceled', 'canceled']);
    // Nothing starts once disposed.
    queue.add(URLS[2]!, DEFAULT_DOWNLOAD_OPTIONS, FOLDER);
    expect(kinds(queue.list())).toEqual(['canceled', 'canceled', 'queued']);
  });
});
