import { describe, expect, it } from 'vitest';
import { errorMessage } from './errors';

describe('errorMessage', () => {
  it('returns the message of Error instances and subclasses', () => {
    expect(errorMessage(new Error('Disk full'))).toBe('Disk full');
    expect(errorMessage(new TypeError('Bad value'))).toBe('Bad value');
  });

  it('coerces non-Error thrown values to strings', () => {
    expect(errorMessage('plain text')).toBe('plain text');
    expect(errorMessage(42)).toBe('42');
    expect(errorMessage(null)).toBe('null');
    expect(errorMessage(undefined)).toBe('undefined');
  });
});
