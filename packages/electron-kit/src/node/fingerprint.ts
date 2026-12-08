import { createHash } from 'node:crypto';
import { open } from 'node:fs/promises';

const CHUNK = 64 * 1024;

/**
 * Names how `fingerprint()` is computed: change it whenever the digest changes, so stored or
 * exported fingerprints from older schemes are never compared against newer ones.
 */
export const FINGERPRINT_SCHEME = 'sha256(size,head64k,tail64k)/32';

/**
 * Cheap content identity: SHA-256 of the file's size plus its first and last 64 KiB, truncated to
 * 32 lowercase hex characters. Enough to recognize a file that was moved or renamed without reading
 * it whole. Rejects when the file ends earlier than `size` claims.
 */
export async function fingerprint(filePath: string, size: number): Promise<string> {
  if (size < 0) {
    throw new RangeError('File size must be non-negative.');
  }
  const handle = await open(filePath, 'r');
  try {
    const hash = createHash('sha256').update(String(size));
    const head = Buffer.alloc(Math.min(CHUNK, size));
    await readFully(handle, head, 0);
    hash.update(head);
    if (size > CHUNK) {
      const tail = Buffer.alloc(Math.min(CHUNK, size - CHUNK));
      await readFully(handle, tail, size - tail.length);
      hash.update(tail);
    }
    return hash.digest('hex').slice(0, 32);
  } finally {
    await handle.close();
  }
}

/**
 * Fills `buffer` from `position`. Throws when the file ends early: it is shorter than `size` says
 * (being written or cut short), so hashing zero-padded bytes would produce a wrong fingerprint.
 */
async function readFully(
  handle: Awaited<ReturnType<typeof open>>,
  buffer: Buffer,
  position: number,
): Promise<void> {
  let filled = 0;
  while (filled < buffer.length) {
    const { bytesRead } = await handle.read(
      buffer,
      filled,
      buffer.length - filled,
      position + filled,
    );
    if (bytesRead === 0) {
      throw new Error('The file is shorter than its size says.');
    }
    filled += bytesRead;
  }
}
