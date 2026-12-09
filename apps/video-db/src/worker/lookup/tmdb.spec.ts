import { beforeEach, describe, expect, it } from 'vitest';
import { FakeTmdb, GOOD_KEY, GOOD_TOKEN, HARBOR_STREET, MORNING_FOG } from '../testing/fake-tmdb';
import { IMAGE_SIZES, LookupError, Tmdb } from './tmdb';

describe('Tmdb', () => {
  let service: FakeTmdb;
  let tmdb: Tmdb;

  /** The reason a lookup failed with, and its message. */
  const failure = async (work: Promise<unknown>): Promise<readonly [string, string]> => {
    try {
      await work;
    } catch (error) {
      if (error instanceof LookupError) {
        return [error.reason, error.message];
      }
      throw error;
    }
    throw new Error('The lookup did not fail');
  };

  beforeEach(() => {
    service = new FakeTmdb();
    tmdb = new Tmdb(service.fetch);
  });

  it('searches by title and year, and says nothing else', async () => {
    service.search = () => [MORNING_FOG.found];

    const found = await tmdb.search(GOOD_KEY, { name: 'Morning Fog', year: 1988 }, 'fr-FR');

    expect(service.requests).toEqual([
      {
        where: 'api.themoviedb.org/3/search/movie',
        parameters: {
          query: 'Morning Fog',
          year: '1988',
          language: 'fr-FR',
          include_adult: 'true',
          page: '1',
        },
        key: 'url',
      },
    ]);
    expect(found).toEqual([
      {
        tmdbId: 4120,
        title: 'Morning Fog',
        originalTitle: 'Morning Fog',
        year: 1988,
        overview: 'A quiet ferryman meets a painter while waiting out a storm.',
        posterPath: '/morning-fog.jpg',
      },
    ]);
  });

  it('leaves the year out of a search that has none', async () => {
    await tmdb.search(GOOD_KEY, { name: 'Linden', year: null }, 'en-US');

    expect(service.sent()).toEqual([
      'api.themoviedb.org/3/search/movie?query=Linden&language=en-US&include_adult=true&page=1',
    ]);
  });

  it('sends a read access token in a header, never in the address', async () => {
    await tmdb.search(GOOD_TOKEN, { name: 'Linden', year: null }, 'en-US');

    expect(service.requests[0]?.key).toBe('header');
  });

  it('reads what it can of an answer, and passes over what is not a film', async () => {
    service.search = () => [
      { id: 1, title: 'Nora', release_date: '', poster_path: null },
      {
        id: 2,
        title: 'Cold Harbor',
        original_title: 'Cold Harbor',
        release_date: 'soon',
        poster_path: '../x',
      },
      { title: 'No id' },
      { id: 3 },
      'not an object',
      null,
    ];

    expect(await tmdb.search(GOOD_KEY, { name: 'x', year: null }, 'en-US')).toEqual([
      {
        tmdbId: 1,
        title: 'Nora',
        originalTitle: 'Nora',
        year: null,
        overview: '',
        posterPath: null,
      },
      {
        tmdbId: 2,
        title: 'Cold Harbor',
        originalTitle: 'Cold Harbor',
        year: null,
        overview: '',
        posterPath: null,
      },
    ]);
  });

  it('reads a film with who directed it, its cast in the order of the bill, and its titles', async () => {
    service.films = { 4120: MORNING_FOG.film };

    const film = await tmdb.film(GOOD_KEY, 4120, 'en-US');

    expect(service.sent()).toEqual([
      'api.themoviedb.org/3/movie/4120?language=en-US&append_to_response=credits%2Ctranslations',
    ]);
    expect(film).toEqual({
      tmdbId: 4120,
      imdbId: 'tt0104120',
      title: 'Morning Fog',
      originalTitle: 'Morning Fog',
      year: 1988,
      runtimeMin: 98,
      posterPath: '/morning-fog.jpg',
      directors: [{ tmdbId: 6101, name: 'Martin Vance' }],
      cast: [
        { tmdbId: 6101, name: 'Martin Vance', character: 'Arthur Bell' },
        { tmdbId: 6102, name: 'Claire Bennett', character: 'Clara Moss' },
        { tmdbId: 6103, name: 'Paul Mercer', character: 'Leo' },
      ],
      titles: new Map([
        ['fr', 'Morning Fog'],
        ['de', 'Morgennebel'],
      ]),
    });
  });

  it('keeps the first ten of a cast, and does without what a film lacks', async () => {
    const cast = Array.from({ length: 14 }, (_, index) => ({
      id: index + 1,
      name: `Actor ${index + 1}`,
      order: index,
    }));
    service.films = { 9: { id: 9, title: 'Crowd', imdb_id: 'none', credits: { cast } } };

    const film = await tmdb.film(GOOD_KEY, 9, 'en-US');

    expect(film.cast.map((actor) => actor.name)).toEqual(
      Array.from({ length: 10 }, (_, index) => `Actor ${index + 1}`),
    );
    expect(film.cast[0]?.character).toBe('');
    expect(film).toMatchObject({
      imdbId: null,
      runtimeMin: null,
      year: null,
      posterPath: null,
      directors: [],
    });
  });

  it('searches shows by title and the year they began, and says nothing else', async () => {
    service.searchShows = () => [HARBOR_STREET.found];

    const found = await tmdb.searchShows(GOOD_KEY, { name: 'Harbor Street', year: 1991 }, 'en-US');
    await tmdb.searchShows(GOOD_KEY, { name: 'Harbor Street', year: null }, 'en-US');

    expect(service.sent()).toEqual([
      'api.themoviedb.org/3/search/tv?query=Harbor Street&first_air_date_year=1991&language=en-US&include_adult=true&page=1',
      'api.themoviedb.org/3/search/tv?query=Harbor Street&language=en-US&include_adult=true&page=1',
    ]);
    expect(found).toEqual([
      {
        tmdbId: 5200,
        title: 'Harbor Street',
        originalTitle: 'Harbor Street',
        year: 1991,
        overview: 'A radio host and three close neighbors cross paths along the waterfront.',
        posterPath: '/harbor-street.jpg',
      },
    ]);
  });

  it('reads a show with who created it, its regular cast, its titles and its seasons', async () => {
    service.shows = { 5200: HARBOR_STREET };

    const show = await tmdb.show(GOOD_KEY, 5200, 'en-US');

    expect(service.sent()).toEqual([
      'api.themoviedb.org/3/tv/5200?language=en-US&append_to_response=aggregate_credits%2Cexternal_ids%2Ctranslations',
    ]);
    expect(show).toEqual({
      tmdbId: 5200,
      imdbId: 'tt0105200',
      title: 'Harbor Street',
      originalTitle: 'Harbor Street',
      year: 1991,
      runtimeMin: null,
      posterPath: '/harbor-street.jpg',
      directors: [
        { tmdbId: 7101, name: 'Arthur Cole' },
        { tmdbId: 7102, name: 'Samir Patel' },
      ],
      // Those in most episodes first.
      cast: [
        { tmdbId: 7102, name: 'Samir Patel', character: 'Samir Patel / Himself' },
        { tmdbId: 7103, name: 'Owen Grant', character: 'Miles Parker' },
        { tmdbId: 7104, name: 'Ben Carter', character: 'Victor' },
      ],
      titles: new Map([
        ['fr', 'Harbor Street'],
        ['ru', 'Харбор-стрит'],
      ]),
      seasons: [0, 1, 2],
    });
  });

  it('reads all the seasons of a show, twenty at a time', async () => {
    const seasons = Array.from({ length: 23 }, (_, season) => season);
    service.shows = {
      7: {
        show: { id: 7, name: 'Long' },
        seasons: Object.fromEntries(
          seasons.map((season) => [
            season,
            {
              episodes: [
                { id: 1000 + season, season_number: season, episode_number: 1, name: `E${season}` },
                // Not of this season: passed over.
                { id: 5000 + season, season_number: season + 1, episode_number: 2 },
              ],
            },
          ]),
        ),
      },
    };

    const episodes = await tmdb.episodes(GOOD_KEY, 7, seasons, 'fr-FR');

    const appended = (from: number, to: number): string =>
      seasons
        .slice(from, to)
        .map((season) => `season%2F${season}`)
        .join('%2C');
    expect(service.sent()).toEqual([
      `api.themoviedb.org/3/tv/7?language=fr-FR&append_to_response=${appended(0, 20)}`,
      `api.themoviedb.org/3/tv/7?language=fr-FR&append_to_response=${appended(20, 23)}`,
    ]);
    expect(episodes).toHaveLength(23);
    expect(episodes[22]).toEqual({
      tmdbId: 1022,
      season: 22,
      number: 1,
      name: 'E22',
      aired: null,
      runtimeMin: null,
    });
  });

  it('says that TMDb does not have a show', async () => {
    expect(await failure(tmdb.show(GOOD_KEY, 404, 'en-US'))).toEqual([
      'not-found',
      'TMDb does not have this show.',
    ]);
  });

  it('downloads a picture without the key, and only from an address TMDb gave', async () => {
    const picture = await tmdb.picture('/morning-fog.jpg', IMAGE_SIZES.poster);

    expect(service.requests).toEqual([
      { where: 'image.tmdb.org/t/p/w342/morning-fog.jpg', parameters: {}, key: 'none' },
    ]);
    expect(picture.kind).toBe('jpg');
    expect(Buffer.from(picture.bytes).toString()).toBe('picture of /t/p/w342/morning-fog.jpg');

    expect(await failure(tmdb.picture('/../secret', IMAGE_SIZES.small))).toEqual([
      'failed',
      'TMDb answered with an error (not the address of a picture).',
    ]);
    expect(service.requests).toHaveLength(1);
  });

  it('says why a lookup failed, in words for the user', async () => {
    expect(await failure(tmdb.check('wrong-key'))).toEqual([
      'refused',
      'TMDb refused the key. Check it in Settings.',
    ]);
    expect(await failure(tmdb.film(GOOD_KEY, 404, 'en-US'))).toEqual([
      'not-found',
      'TMDb does not have this film.',
    ]);
    service.failWith = 429;
    expect((await failure(tmdb.check(GOOD_KEY)))[0]).toBe('busy');
    service.failWith = 503;
    expect(await failure(tmdb.check(GOOD_KEY))).toEqual([
      'failed',
      'TMDb answered with an error (503).',
    ]);
    service.failWith = null;
    await expect(tmdb.check(GOOD_KEY)).resolves.toBeUndefined();
  });

  it('never puts the key in what it says of a failure', async () => {
    service.offline = true;

    const [reason, message] = await failure(
      tmdb.search('my-secret-key', { name: 'Linden', year: null }, 'en-US'),
    );

    expect(reason).toBe('unreachable');
    expect(message).toBe('Cannot reach TMDb. Check the connection.');
    expect(message).not.toContain('my-secret-key');
  });

  it('says so when the answer is not what TMDb answers', async () => {
    const broken = new Tmdb(() => Promise.resolve(new Response('<html>Maintenance</html>')));

    expect(await failure(broken.check(GOOD_KEY))).toEqual([
      'failed',
      'TMDb answered with an error (the answer cannot be read).',
    ]);
  });

  it('aborts an in-flight request when its signal aborts', async () => {
    const controller = new AbortController();
    const started = Promise.withResolvers<AbortSignal | undefined>();
    const client = new Tmdb(
      (_url, init) =>
        new Promise((_resolve, reject) => {
          const signal = init?.signal ?? undefined;
          started.resolve(signal);
          signal?.addEventListener(
            'abort',
            () => {
              reject(new DOMException('Aborted', 'AbortError'));
            },
            { once: true },
          );
        }),
      controller.signal,
    );

    const pending = client.check(GOOD_KEY);
    const signal = await started.promise;
    expect(signal?.aborted).toBe(false);

    controller.abort();

    expect(signal?.aborted).toBe(true);
    expect(await failure(pending)).toEqual([
      'unreachable',
      'Cannot reach TMDb. Check the connection.',
    ]);
  });

  it('does not call fetch once its signal has aborted', async () => {
    const controller = new AbortController();
    controller.abort();
    let called = 0;
    const client = new Tmdb(() => {
      called++;
      return Promise.resolve(new Response());
    }, controller.signal);

    expect((await failure(client.check(GOOD_KEY)))[0]).toBe('unreachable');
    expect(called).toBe(0);
  });

  it('reads Retry-After seconds and dates on HTTP 429 and clamps long waits', async () => {
    const busyError = async (retryAfter: string): Promise<LookupError> => {
      const client = new Tmdb(() =>
        Promise.resolve(
          new Response(null, { status: 429, headers: { 'retry-after': retryAfter } }),
        ),
      );
      try {
        await client.check(GOOD_KEY);
      } catch (error) {
        if (error instanceof LookupError) {
          return error;
        }
        throw error;
      }
      throw new Error('The lookup did not fail');
    };

    expect((await busyError('3')).retryAfterMs).toBe(3_000);
    expect((await busyError('999')).retryAfterMs).toBe(60_000);

    const future = new Date(Date.now() + 5_000).toUTCString();
    const fromDate = (await busyError(future)).retryAfterMs ?? 0;
    expect(fromDate).toBeGreaterThan(0);
    expect(fromDate).toBeLessThanOrEqual(6_000);
  });

  it('rejects oversized JSON and picture responses before buffering them', async () => {
    const hugeHeader = new Tmdb(() =>
      Promise.resolve(
        new Response('{}', {
          status: 200,
          headers: { 'content-length': String(20 * 1024 * 1024) },
        }),
      ),
    );
    expect(await failure(hugeHeader.check(GOOD_KEY))).toEqual([
      'failed',
      'TMDb answered with an error (the answer is too large).',
    ]);

    const hugeStream = new Tmdb(() => {
      let sent = 0;
      const chunk = new Uint8Array(2 * 1024 * 1024);
      const body = new ReadableStream<Uint8Array>({
        pull(controller) {
          if (sent >= 6) {
            controller.close();
            return;
          }
          sent++;
          controller.enqueue(chunk);
        },
      });
      return Promise.resolve(new Response(body, { status: 200 }));
    });
    expect(await failure(hugeStream.picture('/morning-fog.jpg', IMAGE_SIZES.poster))).toEqual([
      'failed',
      'TMDb answered with an error (the answer is too large).',
    ]);
  });
});
