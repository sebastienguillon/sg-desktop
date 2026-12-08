import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';

export { fingerprint, FINGERPRINT_SCHEME } from '@sg/electron-kit/node';

/**
 * SHA-256 of the whole content: proof that two files with the same fingerprint are identical.
 * `signal` stops the reading, which can take long on a large file.
 */
export async function contentHash(filePath: string, signal: AbortSignal): Promise<string> {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(filePath, { highWaterMark: 1024 * 1024, signal })) {
    hash.update(chunk as Buffer);
  }
  return hash.digest('hex');
}
