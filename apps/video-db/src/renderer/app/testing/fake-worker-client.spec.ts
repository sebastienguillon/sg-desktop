import { FakeWorkerClient, settle } from './fake-worker-client';

describe('FakeWorkerClient', () => {
  it('delivers scripted sync and async responses asynchronously and records calls', async () => {
    const worker = new FakeWorkerClient();
    let invoked = false;
    worker.respond('suggestPeople', () => {
      invoked = true;
      return ['Martin Vance'];
    });
    worker.respond('listRoots', () => Promise.resolve([]));

    const pending = worker.call('suggestPeople', 'vance');
    expect(invoked).toBe(false);
    expect(worker.callsTo('suggestPeople')).toEqual([['vance']]);
    expect(await pending).toEqual(['Martin Vance']);
    expect(invoked).toBe(true);
    expect(await worker.call('listRoots')).toEqual([]);
  });

  it('rejects asynchronously when a responder throws synchronously', async () => {
    const worker = new FakeWorkerClient();
    worker.respond('suggestPeople', () => {
      throw new Error('Cannot read catalog.');
    });

    const pending = worker.call('suggestPeople', 'vance');
    await expect(pending).rejects.toThrow('Cannot read catalog.');
  });

  it('clones arguments, results, and emitted payloads across the worker boundary', async () => {
    const worker = new FakeWorkerClient();
    const sentIds = [1, 2];
    const fixtureNames = ['Martin Vance'];
    worker.respond('setEpisodesSeen', (ids) => {
      (ids as number[]).push(99);
    });
    worker.respond('suggestPeople', () => fixtureNames);

    const update = worker.call('setEpisodesSeen', sentIds, true);
    sentIds.push(3);
    await update;
    expect(worker.callsTo('setEpisodesSeen')).toEqual([[[1, 2], true]]);

    const received = await worker.call('suggestPeople', 'vance');
    expect(received).toEqual(fixtureNames);
    expect(received).not.toBe(fixtureNames);
    (received as string[]).push('Mutated');
    expect(fixtureNames).toEqual(['Martin Vance']);

    const delivered: (readonly number[] | null)[] = [];
    worker.on('titlesChanged', (payload) => {
      delivered.push(payload.ids);
      if (payload.ids !== null) {
        (payload.ids as number[]).push(99);
      }
    });
    worker.on('titlesChanged', (payload) => {
      delivered.push(payload.ids);
    });

    const eventPayload = { ids: [4, 5] };
    worker.emit('titlesChanged', eventPayload);
    expect(eventPayload.ids).toEqual([4, 5]);
    expect(delivered).toEqual([
      [4, 5, 99],
      [4, 5],
    ]);
  });

  it('rejects non-cloneable call arguments or results and throws on non-cloneable events', async () => {
    const worker = new FakeWorkerClient();
    worker.respond('getTitle', () => ({ id: 1, bad: () => undefined }) as never);

    await expect(
      worker.call('addRoot', (() => undefined) as unknown as string, 'films'),
    ).rejects.toThrow();
    expect(worker.callsTo('addRoot')).toEqual([]);

    await expect(worker.call('getTitle', 1)).rejects.toThrow();

    expect(() => {
      worker.emit('titlesChanged', { ids: [(() => undefined) as unknown as number] });
    }).toThrow();
  });

  it('rejects in-flight calls on reconnect, increments generation, and ignores late settlements', async () => {
    const worker = new FakeWorkerClient();
    const resolving = Promise.withResolvers<readonly string[]>();
    const rejecting = Promise.withResolvers<readonly string[]>();
    let count = 0;
    worker.respond('suggestPeople', () => {
      count++;
      return count === 1 ? resolving.promise : rejecting.promise;
    });

    const first = worker.call('suggestPeople', 'a');
    const second = worker.call('suggestPeople', 'b');
    const unscripted = worker.call('listRoots');
    await settle();

    expect(worker.generation()).toBe(1);
    worker.reconnect();
    expect(worker.generation()).toBe(2);

    await expect(first).rejects.toThrow('The catalog process restarted.');
    await expect(second).rejects.toThrow('The catalog process restarted.');
    await expect(unscripted).rejects.toThrow('The catalog process restarted.');

    // Late settlements from the dead worker must not surface as unhandled rejections.
    resolving.resolve(['Martin Vance']);
    rejecting.reject(new Error('Late error'));
    await settle();
  });

  it('rejects unscripted calls immediately in strict mode while still recording them', async () => {
    const worker = new FakeWorkerClient({ strict: true });

    await expect(worker.call('getTitle', 42)).rejects.toThrow('Unscripted worker call: getTitle');
    expect(worker.callsTo('getTitle')).toEqual([[42]]);
  });

  it('handles listeners that unsubscribe during emit', () => {
    const worker = new FakeWorkerClient();
    const seen: string[] = [];
    const unsubscribe = worker.on('rootsChanged', () => {
      seen.push('first');
      unsubscribe();
    });
    worker.on('rootsChanged', () => {
      seen.push('second');
    });

    worker.emit('rootsChanged', null);
    worker.emit('rootsChanged', null);
    expect(seen).toEqual(['first', 'second', 'second']);
  });
});
