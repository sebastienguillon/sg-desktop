import { createHash } from 'node:crypto';
import { open } from 'node:fs/promises';

const CHUNK = 64 * 1024;

/**
 * Names how a signature is computed. It is SG Tag's fingerprint, to the byte: a file has the same
 * one in both apps.
 */
export const SIGNATURE_SCHEME = 'sha256(size,head64k,tail64k)/32';

/**
 * Leads every signature stored. A signature computed another way gets another prefix: signatures of
 * different schemes never compare equal, and the old ones are known to need computing again.
 */
const PREFIX = 's1:';

/**
 * The signature of a file's content: what lets the catalogue recognise the file after it was
 * renamed or moved, to another drive too. A hash of the size plus the first and last 64 KiB, so
 * 128 KiB are read whatever the size of the film.
 *
 * It tells files apart; it does not prove two files identical, and it does not survive a tool that
 * rewrites the file (a remux, an added subtitle track).
 */
export async function signatureOf(filePath: string, size: number): Promise<string> {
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
    return PREFIX + hash.digest('hex').slice(0, 32);
  } finally {
    await handle.close();
  }
}

/**
 * Fills `buffer` from `position`. Throws when the file ends before: it is shorter than the size it
 * was listed with, so it is being written, or was cut short, and a signature of it would be wrong.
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
