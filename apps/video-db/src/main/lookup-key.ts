import { createLogger } from '@sg/electron-kit/shared';
import type { LookupKeyStatus } from '@shared/model';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';

const log = createLogger('lookup-key');

/** What the store uses of Electron's `safeStorage`: the encryption of the system's own keychain. */
export interface Safe {
  readonly isEncryptionAvailable: () => boolean;
  readonly encryptString: (text: string) => Buffer;
  readonly decryptString: (encrypted: Buffer) => string;
}

/**
 * Keeps the user's key for TMDb. It is saved encrypted by the system (DPAPI on Windows, the
 * Keychain on macOS, the secret service on Linux), in a file of its own: not in the catalog,
 * whose copies and exports must be free to leave the computer. Where the system cannot encrypt, the
 * key is kept in memory until the app closes, and nothing is written.
 */
export class LookupKeyStore {
  private readonly file: string;
  private readonly safe: Safe;
  private key: string | null = null;
  private kept: LookupKeyStatus['kept'] = 'none';

  constructor(file: string, safe: Safe) {
    this.file = file;
    this.safe = safe;
    this.load();
  }

  get status(): LookupKeyStatus {
    return { kept: this.kept };
  }

  /** The key, for the worker alone: it never goes to a window. */
  read(): string | null {
    return this.key;
  }

  /** Takes `key` in place of the one there is; `null` forgets it. */
  write(key: string | null): LookupKeyStatus {
    this.key = key;
    if (key === null) {
      rmSync(this.file, { force: true });
      this.kept = 'none';
    } else if (this.safe.isEncryptionAvailable()) {
      writeFileSync(this.file, this.safe.encryptString(key), { mode: 0o600 });
      this.kept = 'saved';
    } else {
      rmSync(this.file, { force: true });
      this.kept = 'session';
    }
    return this.status;
  }

  private load(): void {
    if (!existsSync(this.file) || !this.safe.isEncryptionAvailable()) {
      return;
    }
    try {
      const key = this.safe.decryptString(readFileSync(this.file));
      if (key !== '') {
        this.key = key;
        this.kept = 'saved';
      }
    } catch {
      // Encrypted for another account, or damaged: the user gives the key again.
      log.warn('The saved key for TMDb cannot be read; it has to be entered again.');
    }
  }
}
