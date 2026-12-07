import { afterEach, describe, expect, it, vi } from 'vitest';
import { createLogger } from './log';

describe('createLogger', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('prefixes info, warn and error messages with the scope', () => {
    const info = vi.spyOn(console, 'info').mockImplementation(() => undefined);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    const log = createLogger('worker');
    log.info('ready', 42);
    log.warn('retrying');
    log.error('failed', new Error('boom'));

    expect(info).toHaveBeenCalledWith('[worker]', 'ready', 42);
    expect(warn).toHaveBeenCalledWith('[worker]', 'retrying');
    expect(error).toHaveBeenCalledWith('[worker]', 'failed', expect.any(Error));
  });
});
