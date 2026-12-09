import { FRAME_FILE } from '@shared/desktop-api';
import { createLimiter, createLogger } from '@sg/electron-kit/shared';
import { mkdirSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const log = createLogger('frames');

/** Maximum concurrent frame captures so rapid clicks never oversubscribe ffmpeg. */
const MAX_CONCURRENT_FRAMES = 2;

/** A signature of the current scheme (see `signature.ts`): what names the frame of the content. */
const SIGNATURE = /^s1:([0-9a-f]{32})$/;

/**
 * The name of the frame of the content that `signature` tells; `null` for a file that has none
 * (an unreadable one), or one of another scheme.
 */
export function frameName(signature: string | null): string | null {
  const hex = SIGNATURE.exec(signature ?? '')?.[1];
  return hex === undefined ? null : `${hex}.jpg`;
}

/**
 * The frames taken from video files when the user asks for one, kept in a folder of the app's
 * data, never beside the files. A frame is named after the content of the file it was taken from:
 * a file renamed or moved keeps its frame, two copies of one content share theirs, and a file
 * whose content changed has none until asked again.
 */
export class Frames {
  private readonly dir: string;
  /** The frames in the folder; read once, when first needed. */
  private known: Set<string> | null = null;
  /** Frames being taken: asked twice, a frame is taken once. */
  private readonly pending = new Map<string, Promise<string>>();
  /** Caps parallel ffmpeg captures across distinct files. */
  private readonly limit = createLimiter(MAX_CONCURRENT_FRAMES);
  /** Aborted by `stop()`: cuts short running ffmpeg grabs and stops further writes. */
  private readonly stopping = new AbortController();

  constructor(dir: string) {
    this.dir = dir;
  }

  /** The frame of the content that `signature` tells, once one was taken; else `null`. */
  of(signature: string | null): string | null {
    const name = frameName(signature);
    return name !== null && this.names().has(name) ? name : null;
  }

  /**
   * The frame of the content that `signature` tells: the one taken before, or one `render` takes
   * now. Resolves with its file name; rejects with why none could be taken.
   */
  take(
    signature: string | null,
    render: (signal: AbortSignal) => Promise<Uint8Array>,
  ): Promise<string> {
    if (this.stopping.signal.aborted) {
      return Promise.reject(new Error('The catalog is closing.'));
    }
    const name = frameName(signature);
    if (name === null) {
      return Promise.reject(new Error('Cannot take a frame: this file could not be read.'));
    }
    if (this.names().has(name)) {
      return Promise.resolve(name);
    }
    let pending = this.pending.get(name);
    if (pending === undefined) {
      pending = this.limit(async () => {
        this.stopping.signal.throwIfAborted();
        const jpeg = await render(this.stopping.signal);
        this.stopping.signal.throwIfAborted();
        mkdirSync(this.dir, { recursive: true });
        // Complete or not there: written beside its place, then put in it.
        const partial = path.join(this.dir, `${name}.part`);
        writeFileSync(partial, jpeg);
        renameSync(partial, path.join(this.dir, name));
        this.names().add(name);
        return name;
      }).finally(() => {
        this.pending.delete(name);
      });
      this.pending.set(name, pending);
    }
    return pending;
  }

  /** Stops taking frames, aborts those under way and resolves once none is left writing. */
  async stop(): Promise<void> {
    this.stopping.abort();
    await Promise.allSettled([...this.pending.values()]);
  }

  /** Deletes the frames of contents that no file of the catalog has any more. */
  keepOnly(signatures: Iterable<string>): void {
    const kept = new Set<string>();
    for (const signature of signatures) {
      const name = frameName(signature);
      if (name !== null) {
        kept.add(name);
      }
    }
    for (const name of [...this.names()]) {
      if (!kept.has(name)) {
        rmSync(path.join(this.dir, name), { force: true });
        this.names().delete(name);
      }
    }
  }

  private names(): Set<string> {
    if (this.known === null) {
      let files: string[] = [];
      try {
        files = readdirSync(this.dir);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
          log.warn('Cannot list the frames:', error);
        }
      }
      this.known = new Set(files.filter((file) => FRAME_FILE.test(file)));
    }
    return this.known;
  }
}
