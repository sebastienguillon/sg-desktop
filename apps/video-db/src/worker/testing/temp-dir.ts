import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/** Makes a folder of its own for a test, in the system's temporary folder. */
export function makeTempDir(name: string): string {
  return mkdtempSync(path.join(os.tmpdir(), `video-db-${name}-`));
}

/**
 * Deletes a test's folder. Windows may hold a folder for a while after its last file went (an
 * antivirus or the search indexer reading it): it is tried again for a few seconds, and a folder
 * left behind in the temporary folder fails no test.
 */
export function removeTempDir(dir: string): void {
  try {
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
  } catch {
    // Left for the system to clean up.
  }
}
