import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { makeTempDir, removeTempDir } from '../testing/temp-dir';
import { signatureOf } from './signature';
import { isTransportStream, startsLikeTransportStream } from './transport-stream';

const KIB = 1024;

describe('signatureOf', () => {
  let dir: string;

  /** Writes `content` to a file and returns its path. */
  const file = (name: string, content: Buffer): string => {
    const target = path.join(dir, name);
    writeFileSync(target, content);
    return target;
  };
  /** `size` bytes that differ from one position to the next, and with `seed`. */
  const bytes = (size: number, seed = 0): Buffer =>
    Buffer.from(Array.from({ length: size }, (_, index) => (index * 31 + seed) % 251));

  beforeEach(() => {
    dir = makeTempDir('signature');
  });

  afterEach(() => {
    removeTempDir(dir);
  });

  it('is the hash of the size, the first 64 KiB and the last 64 KiB, as SG Tag computes it', async () => {
    const content = bytes(300 * KIB);
    const expected = createHash('sha256')
      .update(String(content.length))
      .update(content.subarray(0, 64 * KIB))
      .update(content.subarray(content.length - 64 * KIB))
      .digest('hex')
      .slice(0, 32);

    expect(await signatureOf(file('a.mkv', content), content.length)).toBe(`s1:${expected}`);
  });

  it('is the same for the same content under another name', async () => {
    const content = bytes(200 * KIB);

    expect(await signatureOf(file('a.mkv', content), content.length)).toBe(
      await signatureOf(file('b.avi', content), content.length),
    );
  });

  it('differs when the start, the end or the size differs', async () => {
    const content = bytes(200 * KIB);
    const otherStart = Buffer.from(content);
    otherStart[10] = 255;
    const otherEnd = Buffer.from(content);
    otherEnd[otherEnd.length - 10] = 255;
    const longer = Buffer.concat([content.subarray(0, 100 * KIB), content]);

    const signatures = await Promise.all(
      [content, otherStart, otherEnd, longer].map((variant, index) =>
        signatureOf(file(`${index}.mkv`, variant), variant.length),
      ),
    );

    expect(new Set(signatures).size).toBe(4);
  });

  it('reads a file smaller than its two chunks once, without overlap', async () => {
    const content = bytes(100 * KIB);
    const expected = createHash('sha256')
      .update(String(content.length))
      .update(content.subarray(0, 64 * KIB))
      .update(content.subarray(64 * KIB))
      .digest('hex')
      .slice(0, 32);

    expect(await signatureOf(file('small.mkv', content), content.length)).toBe(`s1:${expected}`);
    expect(await signatureOf(file('tiny.mkv', bytes(10)), 10)).toMatch(/^s1:[0-9a-f]{32}$/);
  });

  it('refuses a file that is shorter than the size it was listed with', async () => {
    const target = file('partial.mkv', bytes(10 * KIB));

    await expect(signatureOf(target, 200 * KIB)).rejects.toThrow('shorter');
  });

  it('refuses a file that is not there', async () => {
    await expect(signatureOf(path.join(dir, 'nothing.mkv'), 10)).rejects.toThrow();
  });

  describe('isTransportStream', () => {
    const stream = (packet: number, offset: number): Buffer => {
      const content = Buffer.alloc(packet * 5);
      for (let index = 0; index < 5; index++) {
        content[offset + index * packet] = 0x47;
      }
      return content;
    };

    it('knows the two packet layouts', async () => {
      expect(startsLikeTransportStream(stream(188, 0))).toBe(true);
      expect(startsLikeTransportStream(stream(192, 4))).toBe(true);
      expect(await isTransportStream(file('recording.ts', stream(188, 0)))).toBe(true);
      expect(await isTransportStream(file('camera.mts', stream(192, 4)))).toBe(true);
    });

    it('is not fooled by source code, by a short file or by a missing one', async () => {
      const source = Buffer.from("import { Component } from '@angular/core';\n".repeat(20));

      expect(await isTransportStream(file('app.ts', source))).toBe(false);
      expect(await isTransportStream(file('short.ts', Buffer.from([0x47])))).toBe(false);
      expect(await isTransportStream(path.join(dir, 'nothing.ts'))).toBe(false);
    });
  });
});
