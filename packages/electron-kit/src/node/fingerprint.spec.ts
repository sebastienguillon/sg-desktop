import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { fingerprint, FINGERPRINT_SCHEME } from './fingerprint';

const KIB = 1024;

describe('fingerprint', () => {
  let dir: string;

  const file = (name: string, content: Buffer): string => {
    const target = path.join(dir, name);
    writeFileSync(target, content);
    return target;
  };

  const bytes = (size: number, seed = 0): Buffer =>
    Buffer.from(Array.from({ length: size }, (_, index) => (index * 31 + seed) % 251));

  beforeEach(() => {
    dir = mkdtempSync(path.join(os.tmpdir(), 'electron-kit-fp-'));
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  });

  it('hashes the size, first 64 KiB and last 64 KiB to 32 lowercase hex characters', async () => {
    const content = bytes(300 * KIB);
    const expected = createHash('sha256')
      .update(String(content.length))
      .update(content.subarray(0, 64 * KIB))
      .update(content.subarray(content.length - 64 * KIB))
      .digest('hex')
      .slice(0, 32);

    expect(FINGERPRINT_SCHEME).toBe('sha256(size,head64k,tail64k)/32');
    expect(await fingerprint(file('a.mkv', content), content.length)).toBe(expected);
  });

  it('returns the same digest for identical content under another name', async () => {
    const content = bytes(200 * KIB);
    expect(await fingerprint(file('a.mkv', content), content.length)).toBe(
      await fingerprint(file('b.avi', content), content.length),
    );
  });

  it('differs when the start, end or size differs', async () => {
    const content = bytes(200 * KIB);
    const otherStart = Buffer.from(content);
    otherStart[10] = 255;
    const otherEnd = Buffer.from(content);
    otherEnd[otherEnd.length - 10] = 255;
    const longer = Buffer.concat([content.subarray(0, 100 * KIB), content]);

    const digests = await Promise.all(
      [content, otherStart, otherEnd, longer].map((variant, index) =>
        fingerprint(file(`${index}.mkv`, variant), variant.length),
      ),
    );

    expect(new Set(digests).size).toBe(4);
  });

  it('reads a file smaller than two chunks without overlap, and handles empty files', async () => {
    const content = bytes(100 * KIB);
    const expected = createHash('sha256')
      .update(String(content.length))
      .update(content.subarray(0, 64 * KIB))
      .update(content.subarray(64 * KIB))
      .digest('hex')
      .slice(0, 32);

    expect(await fingerprint(file('small.mkv', content), content.length)).toBe(expected);
    expect(await fingerprint(file('empty.bin', Buffer.alloc(0)), 0)).toBe(
      createHash('sha256').update('0').digest('hex').slice(0, 32),
    );
  });

  it('refuses files that are shorter than claimed, negative sizes, and missing files', async () => {
    const target = file('partial.mkv', bytes(10 * KIB));

    await expect(fingerprint(target, 200 * KIB)).rejects.toThrow('shorter');
    await expect(fingerprint(target, -1)).rejects.toThrow('non-negative');
    await expect(fingerprint(path.join(dir, 'missing.mkv'), 10)).rejects.toThrow();
  });
});
