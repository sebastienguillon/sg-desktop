import { describe, expect, it } from 'vitest';
import { createLimiter, mapLimit } from './async';

const tick = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 1));

describe('createLimiter', () => {
  it('never runs more than `concurrency` tasks, even when new tasks arrive as slots free up', async () => {
    const limit = createLimiter(2);
    let active = 0;
    let peak = 0;
    const task = async (): Promise<void> => {
      active++;
      peak = Math.max(peak, active);
      await tick();
      active--;
    };
    const first = Array.from({ length: 5 }, () => limit(task));
    // Late arrivals compete with queued waiters for released slots.
    await tick();
    const late = Array.from({ length: 5 }, () => limit(task));
    await Promise.all([...first, ...late]);
    expect(peak).toBe(2);
  });

  it('starts queued tasks in FIFO order and releases its slot after a rejection', async () => {
    const limit = createLimiter(1);
    const started: string[] = [];
    const gate = Promise.withResolvers<undefined>();

    const first = limit(async () => {
      started.push('first');
      await gate.promise;
      throw new Error('failed');
    });
    const second = limit(() => {
      started.push('second');
      return Promise.resolve('ok');
    });
    const third = limit(() => {
      started.push('third');
      return Promise.resolve('done');
    });

    expect(started).toEqual(['first']);
    gate.resolve(undefined);
    await expect(first).rejects.toThrow('failed');
    await expect(Promise.all([second, third])).resolves.toEqual(['ok', 'done']);
    expect(started).toEqual(['first', 'second', 'third']);
  });

  it('rejects a non-positive or non-integer concurrency', () => {
    expect(() => createLimiter(0)).toThrow(RangeError);
    expect(() => createLimiter(-2)).toThrow(RangeError);
    expect(() => createLimiter(1.5)).toThrow(RangeError);
    expect(() => createLimiter(Number.NaN)).toThrow(RangeError);
  });
});

describe('mapLimit', () => {
  it('preserves order within the concurrency limit', async () => {
    let active = 0;
    let peak = 0;
    const result = await mapLimit([30, 10, 20, 5], 2, async (ms, index) => {
      active++;
      peak = Math.max(peak, active);
      await new Promise((resolve) => setTimeout(resolve, ms));
      active--;
      return `${index}:${ms * 2}`;
    });
    expect(peak).toBeLessThanOrEqual(2);
    expect(result).toEqual(['0:60', '1:20', '2:40', '3:10']);
  });

  it('returns an empty list for empty input and rejects invalid concurrency', async () => {
    await expect(mapLimit([], 2, () => Promise.resolve(1))).resolves.toEqual([]);
    await expect(mapLimit([1], 0, (value) => Promise.resolve(value))).rejects.toThrow(RangeError);
  });
});
