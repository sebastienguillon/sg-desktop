import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Safe } from './lookup-key';
import { LookupKeyStore } from './lookup-key';

/** Encryption that tests can see through: the text, backwards, behind a mark. */
const safe = (available = true): Safe => ({
  isEncryptionAvailable: () => available,
  encryptString: (text) => Buffer.from(`enc:${Array.from(text).reverse().join('')}`),
  decryptString: (encrypted) => {
    const text = encrypted.toString();
    if (!text.startsWith('enc:')) {
      throw new Error('Not encrypted by this system');
    }
    return Array.from(text.slice(4)).reverse().join('');
  },
});

describe('LookupKeyStore', () => {
  let dir: string;
  let file: string;

  beforeEach(() => {
    dir = mkdtempSync(path.join(os.tmpdir(), 'video-db-lookup-key-'));
    file = path.join(dir, 'lookup-key');
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
  });

  it('knows no key at first', () => {
    const store = new LookupKeyStore(file, safe());

    expect(store.status).toEqual({ kept: 'none' });
    expect(store.read()).toBeNull();
    expect(existsSync(file)).toBe(false);
  });

  it('saves a key encrypted, and reads it again at the next launch', () => {
    expect(new LookupKeyStore(file, safe()).write('abc123')).toEqual({ kept: 'saved' });

    expect(readFileSync(file, 'utf8')).toBe('enc:321cba');
    const next = new LookupKeyStore(file, safe());
    expect(next.read()).toBe('abc123');
    expect(next.status).toEqual({ kept: 'saved' });
  });

  it('forgets a key, and its file with it', () => {
    const store = new LookupKeyStore(file, safe());
    store.write('abc123');

    expect(store.write(null)).toEqual({ kept: 'none' });

    expect(store.read()).toBeNull();
    expect(existsSync(file)).toBe(false);
    expect(new LookupKeyStore(file, safe()).read()).toBeNull();
  });

  it('writes nothing where the system cannot encrypt, and keeps the key until the app closes', () => {
    const store = new LookupKeyStore(file, safe(false));

    expect(store.write('abc123')).toEqual({ kept: 'session' });

    expect(store.read()).toBe('abc123');
    expect(existsSync(file)).toBe(false);
    expect(new LookupKeyStore(file, safe(false)).read()).toBeNull();
  });

  it('asks for the key again when the saved one cannot be read', () => {
    writeFileSync(file, 'saved by another account');

    const store = new LookupKeyStore(file, safe());

    expect(store.read()).toBeNull();
    expect(store.status).toEqual({ kept: 'none' });
  });
});
