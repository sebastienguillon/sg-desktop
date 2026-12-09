import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { makeTempDir, removeTempDir } from '../testing/temp-dir';
import { frameName, Frames } from './frames';

const FIRST = 's1:0123456789abcdef0123456789abcdef';
const SECOND = 's1:fedcba9876543210fedcba9876543210';
const JPEG = Uint8Array.of(0xff, 0xd8, 0xff, 0xd9);
/** Longer than `vi.waitFor`'s 1 s: the disk is slow when the machine is busy. */
const WAIT = { timeout: 10_000 };

describe('frameName', () => {
  it('names a frame after the content it was taken from', () => {
    expect(frameName(FIRST)).toBe('0123456789abcdef0123456789abcdef.jpg');
  });

  it('names none for a file that could not be read, or a signature of another kind', () => {
    expect(frameName(null)).toBeNull();
    expect(frameName('s2:0123456789abcdef0123456789abcdef')).toBeNull();
    expect(frameName('s1:../../evil')).toBeNull();
  });
});

describe('Frames', () => {
  let dir: string;
  let framesDir: string;
  let renders: number;

  const render = (): Promise<Uint8Array> => {
    renders++;
    return Promise.resolve(JPEG);
  };

  beforeEach(() => {
    dir = makeTempDir('frames');
    framesDir = path.join(dir, 'frames');
    renders = 0;
  });

  afterEach(() => {
    removeTempDir(dir);
  });

  it('has no frame before one is taken, and keeps the one taken', async () => {
    const frames = new Frames(framesDir);
    expect(frames.of(FIRST)).toBeNull();

    const name = await frames.take(FIRST, render);

    expect(name).toBe(frameName(FIRST));
    expect(frames.of(FIRST)).toBe(name);
    expect(readFileSync(path.join(framesDir, name))).toEqual(Buffer.from(JPEG));
    expect(readdirSync(framesDir)).toEqual([name]);
    // As the app finds it when it starts again.
    expect(new Frames(framesDir).of(FIRST)).toBe(name);
  });

  it('takes a frame once, asked twice at once or later', async () => {
    const frames = new Frames(framesDir);

    const [first, second] = await Promise.all([
      frames.take(FIRST, render),
      frames.take(FIRST, render),
    ]);
    const third = await frames.take(FIRST, render);

    expect(new Set([first, second, third]).size).toBe(1);
    expect(renders).toBe(1);
  });

  it('renders at most two distinct frames at once', async () => {
    const frames = new Frames(framesDir);
    const signatures = [
      's1:11111111111111111111111111111111',
      's1:22222222222222222222222222222222',
      's1:33333333333333333333333333333333',
      's1:44444444444444444444444444444444',
    ];
    let active = 0;
    let peak = 0;
    const gates = signatures.map(() => Promise.withResolvers<Uint8Array>());
    const started = signatures.map(() => Promise.withResolvers<undefined>());

    const tasks = signatures.map((signature, index) =>
      frames.take(signature, async () => {
        active++;
        peak = Math.max(peak, active);
        started[index]?.resolve(undefined);
        try {
          return await (gates[index]?.promise ?? Promise.resolve(JPEG));
        } finally {
          active--;
        }
      }),
    );

    await Promise.all([started[0]?.promise, started[1]?.promise]);
    await Promise.resolve();
    expect(active).toBe(2);
    expect(peak).toBe(2);

    for (const gate of gates) {
      gate.resolve(JPEG);
    }
    const names = await Promise.all(tasks);
    expect(names).toEqual(signatures.map((signature) => frameName(signature)));
    expect(peak).toBe(2);
  });

  it('keeps nothing when no frame could be taken, and tries again when asked again', async () => {
    const frames = new Frames(framesDir);

    await expect(
      frames.take(FIRST, () => Promise.reject(new Error('Cannot read a frame of this file.'))),
    ).rejects.toThrow('Cannot read a frame of this file.');

    expect(frames.of(FIRST)).toBeNull();
    expect(existsSync(framesDir) ? readdirSync(framesDir) : []).toEqual([]);
    expect(await frames.take(FIRST, render)).toBe(frameName(FIRST));
  });

  it('takes no frame of a file that could not be read', async () => {
    await expect(new Frames(framesDir).take(null, render)).rejects.toThrow('could not be read');
    expect(renders).toBe(0);
  });

  it('deletes the frames of contents that the catalog has no more, and nothing else', async () => {
    const frames = new Frames(framesDir);
    await frames.take(FIRST, render);
    await frames.take(SECOND, render);
    mkdirSync(framesDir, { recursive: true });
    writeFileSync(path.join(framesDir, 'notes.txt'), 'not a frame');

    frames.keepOnly([FIRST, 's1:00000000000000000000000000000000']);

    expect(frames.of(FIRST)).not.toBeNull();
    expect(frames.of(SECOND)).toBeNull();
    // Windows lists a deleted file until whoever still has it open (an antivirus reading the new
    // frame) lets go of it.
    await vi.waitFor(() => {
      expect(readdirSync(framesDir).sort()).toEqual([frameName(FIRST), 'notes.txt']);
    }, WAIT);
  });

  it('keeps nothing and fails nothing when no frame was ever taken', () => {
    new Frames(framesDir).keepOnly([FIRST]);

    expect(existsSync(framesDir)).toBe(false);
  });

  describe('stop', () => {
    it('aborts frames under way, waits for them to settle, and writes nothing after stopping', async () => {
      const frames = new Frames(framesDir);
      const started = Promise.withResolvers<AbortSignal>();
      const finish = Promise.withResolvers<Uint8Array>();

      const taken = frames.take(FIRST, (signal) => {
        started.resolve(signal);
        return finish.promise;
      });
      const signal = await started.promise;
      expect(signal.aborted).toBe(false);

      let stopped = false;
      const stopping = frames.stop().then(() => {
        stopped = true;
      });
      await Promise.resolve();
      expect(signal.aborted).toBe(true);
      expect(stopped).toBe(false);

      const takenRejection = expect(taken).rejects.toMatchObject({ name: 'AbortError' });
      finish.resolve(JPEG);
      await stopping;
      expect(stopped).toBe(true);
      await takenRejection;
      expect(frames.of(FIRST)).toBeNull();
      expect(existsSync(framesDir)).toBe(false);
    });

    it('refuses to take new frames once stopped', async () => {
      const frames = new Frames(framesDir);
      await frames.stop();

      await expect(frames.take(FIRST, render)).rejects.toThrow('closing');
      expect(renders).toBe(0);
    });
  });
});
