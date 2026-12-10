import { FakeWorkerClient, settle } from './fake-worker-client';

describe('FakeWorkerClient', () => {
  it('delivers scripted sync and async responses asynchronously and records calls', async () => {
    const worker = new FakeWorkerClient();
    let invoked = false;
    worker.respond('findDuplicates', () => {
      invoked = true;
      return 3;
    });
    worker.respond('listRoots', () => Promise.resolve([]));

    const pending = worker.call('findDuplicates');
    expect(invoked).toBe(false);
    expect(worker.callsTo('findDuplicates')).toEqual([[]]);
    expect(await pending).toBe(3);
    expect(invoked).toBe(true);
    expect(await worker.call('listRoots')).toEqual([]);
  });

  it('rejects asynchronously when a responder throws synchronously', async () => {
    const worker = new FakeWorkerClient();
    worker.respond('findDuplicates', () => {
      throw new Error('Cannot read library.');
    });

    const pending = worker.call('findDuplicates');
    await expect(pending).rejects.toThrow('Cannot read library.');
  });

  it('clones arguments, results, and emitted payloads across the worker boundary', async () => {
    const worker = new FakeWorkerClient();
    const sentIds = [1, 2];
    const fixtureTags = [{ id: 10, name: 'Trip', fileCount: 2 }];
    worker.respond('getSelectionTags', (ids) => {
      (ids as number[]).push(99);
      return fixtureTags;
    });

    const pending = worker.call('getSelectionTags', sentIds);
    sentIds.push(3);

    const received = await pending;
    expect(worker.callsTo('getSelectionTags')).toEqual([[[1, 2]]]);
    expect(received).toEqual(fixtureTags);
    expect(received).not.toBe(fixtureTags);
    (received[0] as { name: string }).name = 'Mutated';
    expect(fixtureTags[0]?.name).toBe('Trip');

    const delivered: (readonly number[] | null)[] = [];
    worker.on('filesChanged', (payload) => {
      delivered.push(payload.ids);
      if (payload.ids !== null) {
        (payload.ids as number[]).push(99);
      }
    });
    worker.on('filesChanged', (payload) => {
      delivered.push(payload.ids);
    });

    const eventPayload = { ids: [4, 5] };
    worker.emit('filesChanged', eventPayload);
    expect(eventPayload.ids).toEqual([4, 5]);
    expect(delivered).toEqual([
      [4, 5, 99],
      [4, 5],
    ]);
  });

  it('rejects non-cloneable call arguments or results and throws on non-cloneable events', async () => {
    const worker = new FakeWorkerClient();
    worker.respond('getDetails', () => ({ id: 1, bad: () => undefined }) as never);

    await expect(worker.call('addRoot', (() => undefined) as unknown as string)).rejects.toThrow();
    expect(worker.callsTo('addRoot')).toEqual([]);

    await expect(worker.call('getDetails', 1)).rejects.toThrow();

    expect(() => {
      worker.emit('filesChanged', { ids: [(() => undefined) as unknown as number] });
    }).toThrow();
  });

  it('rejects in-flight calls on reconnect, increments generation, and ignores late settlements', async () => {
    const worker = new FakeWorkerClient();
    const resolving = Promise.withResolvers<number>();
    const rejecting = Promise.withResolvers<number>();
    let count = 0;
    worker.respond('findDuplicates', () => {
      count++;
      return count === 1 ? resolving.promise : rejecting.promise;
    });

    const first = worker.call('findDuplicates');
    const second = worker.call('findDuplicates');
    const unscripted = worker.call('listRoots');
    await settle();

    expect(worker.generation()).toBe(1);
    worker.reconnect();
    expect(worker.generation()).toBe(2);

    await expect(first).rejects.toThrow('The worker restarted.');
    await expect(second).rejects.toThrow('The worker restarted.');
    await expect(unscripted).rejects.toThrow('The worker restarted.');

    // Late settlements from the dead worker must not surface as unhandled rejections.
    resolving.resolve(7);
    rejecting.reject(new Error('Late error'));
    await settle();
  });

  it('rejects unscripted calls immediately in strict mode while still recording them', async () => {
    const worker = new FakeWorkerClient({ strict: true });

    await expect(worker.call('getDetails', 42)).rejects.toThrow(
      'Unscripted worker call: getDetails',
    );
    expect(worker.callsTo('getDetails')).toEqual([[42]]);
  });

  it('handles listeners that unsubscribe during emit', () => {
    const worker = new FakeWorkerClient();
    const seen: string[] = [];
    const unsubscribe = worker.on('tagsChanged', () => {
      seen.push('first');
      unsubscribe();
    });
    worker.on('tagsChanged', () => {
      seen.push('second');
    });

    worker.emit('tagsChanged', null);
    worker.emit('tagsChanged', null);
    expect(seen).toEqual(['first', 'second', 'second']);
  });
});
