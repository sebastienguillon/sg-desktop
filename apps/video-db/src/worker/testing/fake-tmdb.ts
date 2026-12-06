import type { Fetch } from '../lookup/tmdb';

/** The API key the fake takes; a read access token it takes is `GOOD_TOKEN`. */
export const GOOD_KEY = 'good-key';
export const GOOD_TOKEN = 'aaa.bbb.ccc';

/** A request as the fake received it. */
export interface FakeRequest {
  /** Host and path: `api.themoviedb.org/3/search/movie`. */
  readonly where: string;
  /** The parameters of the address, the key left out. */
  readonly parameters: Readonly<Record<string, string>>;
  /** Whether the key came in the address (`url`), in a header (`header`), or not at all. */
  readonly key: 'url' | 'header' | 'none';
}

/**
 * Stands in for the TMDb web service: answers as it does, from what a test gives it, and records
 * every request, so that a test can say exactly what was sent out.
 */
export class FakeTmdb {
  readonly requests: FakeRequest[] = [];
  /** What a search answers; given the parameters of the search. */
  search: (parameters: Readonly<Record<string, string>>) => readonly unknown[] = () => [];
  /** What a search for shows answers; given the parameters of the search, its page among them. */
  searchShows: (parameters: Readonly<Record<string, string>>) => readonly unknown[] = () => [];
  /** How many pages a search for shows says it has. */
  showPages = 1;
  /** The films it knows, by id, as `/movie/{id}` answers them. */
  films: Readonly<Record<number, object>> = {};
  /**
   * The shows it knows, by id, as `/tv/{id}` answers them, and their seasons by number, as each
   * is appended to that answer.
   */
  shows: Readonly<Record<number, { show: object; seasons: Readonly<Record<number, object>> }>> = {};
  /** The network is down: every request fails before it is answered. */
  offline = false;
  /** It has no pictures to give: each one asked for is not found. */
  noPictures = false;
  /** When set, the status every request to the API is answered with. */
  failWith: number | null = null;

  readonly fetch: Fetch = (address, init) => {
    const url = new URL(address);
    const headers = new Headers(init?.headers);
    const authorization = headers.get('Authorization');
    const apiKey = url.searchParams.get('api_key');
    const parameters = Object.fromEntries(
      Array.from(url.searchParams).filter(([name]) => name !== 'api_key'),
    );
    let key: FakeRequest['key'] = 'none';
    if (apiKey !== null) {
      key = 'url';
    } else if (authorization !== null) {
      key = 'header';
    }
    this.requests.push({ where: `${url.host}${url.pathname}`, parameters, key });
    if (this.offline) {
      return Promise.reject(new TypeError(`fetch failed: ${address}`));
    }
    if (url.host === 'image.tmdb.org') {
      return Promise.resolve(
        this.noPictures
          ? new Response('Not found', { status: 404 })
          : new Response(`picture of ${url.pathname}`),
      );
    }
    const allowed = apiKey === GOOD_KEY || authorization === `Bearer ${GOOD_TOKEN}`;
    if (!allowed) {
      return Promise.resolve(json({ status_code: 7, success: false }, 401));
    }
    if (this.failWith !== null) {
      return Promise.resolve(json({ success: false }, this.failWith));
    }
    return Promise.resolve(this.answer(url.pathname, parameters));
  };

  /** The requests made so far, as `where?name=value&…`, and forgets them. */
  sent(): string[] {
    return this.requests.splice(0).map(({ where, parameters }) => {
      const query = new URLSearchParams(parameters).toString();
      return query === '' ? where : `${where}?${query.replaceAll('+', ' ')}`;
    });
  }

  private answer(pathname: string, parameters: Readonly<Record<string, string>>): Response {
    if (pathname === '/3/configuration') {
      return json({ images: {} });
    }
    if (pathname === '/3/search/movie') {
      return json({ page: 1, results: this.search(parameters) });
    }
    if (pathname === '/3/search/tv') {
      return json({
        page: Number(parameters['page'] ?? '1'),
        results: this.searchShows(parameters),
        total_pages: this.showPages,
      });
    }
    const showId = /^\/3\/tv\/(\d+)$/.exec(pathname)?.[1];
    if (showId !== undefined) {
      return this.show(Number(showId), parameters['append_to_response'] ?? '');
    }
    const id = /^\/3\/movie\/(\d+)$/.exec(pathname)?.[1];
    const film = id === undefined ? undefined : this.films[Number(id)];
    return film === undefined ? NOT_FOUND() : json(film);
  }

  /** A show, with the seasons asked for appended as TMDb does: `"season/2": {…}`. */
  private show(id: number, appended: string): Response {
    const known = this.shows[id];
    if (known === undefined) {
      return NOT_FOUND();
    }
    const parts = appended.split(',').filter((part) => part !== '');
    if (parts.length > 20) {
      return json({ status_code: 47, success: false }, 400);
    }
    const seasons = Object.fromEntries(
      parts.flatMap((part) => {
        const season = /^season\/(\d+)$/.exec(part)?.[1];
        const found = season === undefined ? undefined : known.seasons[Number(season)];
        return found === undefined ? [] : [[part, found]];
      }),
    );
    return json({ ...known.show, ...seasons });
  }
}

const NOT_FOUND = (): Response => json({ status_code: 34, success: false }, 404);

function json(body: object, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

/**
 * `Harbor Street` as TMDb answers it, for a search (`found`), in full (`show`), and its seasons:
 * here the specials and two seasons of a few episodes each.
 */
export const HARBOR_STREET = {
  found: {
    id: 5200,
    name: 'Harbor Street',
    original_name: 'Harbor Street',
    first_air_date: '1991-06-12',
    overview: 'A radio host and three close neighbours cross paths along the waterfront.',
    poster_path: '/harbor-street.jpg',
  },
  show: {
    id: 5200,
    name: 'Harbor Street',
    original_name: 'Harbor Street',
    first_air_date: '1991-06-12',
    episode_run_time: [],
    poster_path: '/harbor-street.jpg',
    created_by: [
      { id: 7101, name: 'Arthur Cole' },
      { id: 7102, name: 'Samir Patel' },
    ],
    seasons: [{ season_number: 0 }, { season_number: 1 }, { season_number: 2 }],
    external_ids: { imdb_id: 'tt0105200', tvdb_id: 81200 },
    aggregate_credits: {
      cast: [
        {
          id: 7103,
          name: 'Owen Grant',
          roles: [{ character: 'Miles Parker', episode_count: 140 }],
          total_episode_count: 140,
          order: 3,
        },
        {
          id: 7102,
          name: 'Samir Patel',
          roles: [
            { character: 'Samir Patel', episode_count: 142 },
            { character: 'Himself', episode_count: 2 },
          ],
          total_episode_count: 142,
          order: 0,
        },
        {
          id: 7104,
          name: 'Ben Carter',
          roles: [{ character: 'Victor', episode_count: 38 }],
          total_episode_count: 38,
          order: 9,
        },
      ],
    },
    translations: {
      translations: [
        { iso_639_1: 'fr', iso_3166_1: 'FR', data: { name: 'Harbor Street' } },
        { iso_639_1: 'ru', iso_3166_1: 'RU', data: { name: 'Харбор-стрит' } },
      ],
    },
  },
  seasons: {
    0: {
      season_number: 0,
      episodes: [
        { id: 900, season_number: 0, episode_number: 1, name: 'Episode 1', air_date: null },
      ],
    },
    1: {
      season_number: 1,
      episodes: [
        {
          id: 101,
          season_number: 1,
          episode_number: 1,
          name: 'The Harbor Pilot',
          air_date: '1991-06-12',
          runtime: 23,
        },
        {
          id: 102,
          season_number: 1,
          episode_number: 2,
          name: 'The Night Watch',
          air_date: '1991-09-18',
          runtime: 23,
        },
      ],
    },
    2: {
      season_number: 2,
      episodes: [
        {
          id: 203,
          season_number: 2,
          episode_number: 3,
          name: 'The Overcoat',
          air_date: '1992-02-14',
          runtime: 23,
        },
      ],
    },
  },
} as const;

/** `Morning Fog` as TMDb answers it, for a search (`found`) and in full (`film`). */
export const MORNING_FOG = {
  found: {
    id: 4120,
    title: 'Morning Fog',
    original_title: 'Morning Fog',
    release_date: '1988-04-19',
    overview: 'A quiet ferryman meets a painter while waiting out a storm.',
    poster_path: '/morning-fog.jpg',
  },
  film: {
    id: 4120,
    imdb_id: 'tt0104120',
    title: 'Morning Fog',
    original_title: 'Morning Fog',
    release_date: '1988-04-19',
    runtime: 98,
    poster_path: '/morning-fog.jpg',
    credits: {
      cast: [
        { id: 6102, name: 'Claire Bennett', character: 'Clara Moss', order: 1 },
        { id: 6101, name: 'Martin Vance', character: 'Arthur Bell', order: 0 },
        { id: 6103, name: 'Paul Mercer', character: 'Leo', order: 2 },
      ],
      crew: [
        { id: 6101, name: 'Martin Vance', job: 'Director', department: 'Directing' },
        { id: 6101, name: 'Martin Vance', job: 'Screenplay', department: 'Writing' },
        { id: 6104, name: 'Owen Brooks', job: 'Director of Photography', department: 'Camera' },
      ],
    },
    translations: {
      translations: [
        { iso_639_1: 'fr', iso_3166_1: 'FR', data: { title: 'Morning Fog' } },
        { iso_639_1: 'de', iso_3166_1: 'DE', data: { title: 'Morgennebel' } },
        { iso_639_1: 'en', iso_3166_1: 'US', data: { title: '' } },
      ],
    },
  },
} as const;
