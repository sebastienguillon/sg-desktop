import type { LookupQuery, LookupSubject } from '@shared/model';
import { MAX_CAST } from '@shared/model';

export type { LookupSubject } from '@shared/model';

/** `fetch`, as lookups use it: the worker gives Electron's, which goes through the system's proxy. */
export type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

const API = 'https://api.themoviedb.org/3';
const IMAGES = 'https://image.tmdb.org/t/p';
/** A request is given up on past this delay. */
const TIMEOUT_MS = 15_000;
/** Upper bound on a parsed `Retry-After` delay from HTTP 429 responses. */
const MAX_RETRY_AFTER_MS = 60_000;
/** Maximum accepted JSON response size (16 MiB). */
const MAX_JSON_BYTES = 16 * 1024 * 1024;
/** Maximum accepted poster image size (10 MiB). */
const MAX_PICTURE_BYTES = 10 * 1024 * 1024;
/** The path of a picture as TMDb gives it: `/kqjL17yufvn9OVLyXYpvtyrFfak.jpg`. */
const IMAGE_PATH = /^\/[\w-]+\.(jpg|png|webp)$/;

/** `small` for a list of candidates, `poster` for the film itself. */
export const IMAGE_SIZES = { small: 'w92', poster: 'w342' } as const;

/** TMDb takes this many parts appended to one answer at most. */
const MAX_APPENDED = 20;

export type LookupFailure = 'no-key' | 'refused' | 'busy' | 'unreachable' | 'not-found' | 'failed';

const MESSAGES: Readonly<Record<LookupFailure, (subject: LookupSubject) => string>> = {
  'no-key': (subject) => `Looking a ${subject} up needs a key for TMDb. Add one in Settings.`,
  refused: () => 'TMDb refused the key. Check it in Settings.',
  busy: () => 'TMDb is asked too much right now. Try again in a moment.',
  unreachable: () => 'Cannot reach TMDb. Check the connection.',
  'not-found': (subject) => `TMDb does not have this ${subject}.`,
  failed: () => 'TMDb answered with an error.',
};

/** A lookup that did not work. Its message is for the user, and never holds the key. */
export class LookupError extends Error {
  override readonly name = 'LookupError';
  readonly reason: LookupFailure;
  /** Delay requested by HTTP 429 `Retry-After`, when present and valid. */
  readonly retryAfterMs: number | null;

  constructor(
    reason: LookupFailure,
    detail = '',
    subject: LookupSubject = 'film',
    retryAfterMs: number | null = null,
  ) {
    const message = MESSAGES[reason](subject);
    super(detail === '' ? message : `${message.slice(0, -1)} (${detail}).`);
    this.reason = reason;
    this.retryAfterMs = retryAfterMs;
  }
}

/** A film, or a show, that a search found. */
export interface FoundFilm {
  readonly tmdbId: number;
  /** In the language asked for. */
  readonly title: string;
  readonly originalTitle: string;
  /** For a show, the year it began. */
  readonly year: number | null;
  readonly overview: string;
  readonly posterPath: string | null;
}

export interface FilmPerson {
  readonly tmdbId: number;
  readonly name: string;
}

export interface FilmActor extends FilmPerson {
  readonly character: string;
}

/** What TMDb knows of a film, as much of it as the catalog keeps. */
export interface FilmRecord extends Omit<FoundFilm, 'overview'> {
  readonly imdbId: string | null;
  readonly runtimeMin: number | null;
  /** Of a show, who created it. */
  readonly directors: readonly FilmPerson[];
  /** The first names on the bill, in its order; of a show, those in most of its episodes. */
  readonly cast: readonly FilmActor[];
  /** Its title in other languages, by language code (`fr`, `en`). */
  readonly titles: ReadonlyMap<string, string>;
}

/** What TMDb knows of a show: as of a film, and which seasons it has. */
export interface ShowRecord extends FilmRecord {
  /** The numbers of its seasons, 0 for its specials. */
  readonly seasons: readonly number[];
}

/** An episode of a show, as TMDb numbers it. */
export interface TmdbEpisode {
  readonly tmdbId: number;
  /** 0 for a special. */
  readonly season: number;
  readonly number: number;
  /** In the language asked for; may be empty. */
  readonly name: string;
  /** `2014-05-08`, the day it was first on. */
  readonly aired: string | null;
  readonly runtimeMin: number | null;
}

export interface Picture {
  readonly bytes: Uint8Array;
  /** `jpg`, `png` or `webp`. */
  readonly kind: string;
}

/**
 * The TMDb web service (https://developer.themoviedb.org), as much of it as lookups use. A search
 * sends a title and a year; reading a film, a show, its seasons and their pictures sends ids that
 * TMDb itself gave. The key goes in a header when it is a read access token, and in the address
 * when it is an API key, the only place TMDb takes one: no address is ever logged or put in an
 * error.
 */
export class Tmdb {
  private readonly fetch: Fetch;
  private readonly signal: AbortSignal | undefined;

  constructor(fetch: Fetch, signal?: AbortSignal) {
    this.fetch = fetch;
    this.signal = signal;
  }

  /** Rejects with why when TMDb does not take `key`. Sends nothing but the key. */
  async check(key: string): Promise<void> {
    await this.read(key, 'configuration', {});
  }

  /** The films called `query.name`, the likeliest first; of `query.year` when there is one. */
  async search(key: string, query: LookupQuery, language: string): Promise<FoundFilm[]> {
    const answer = await this.read(key, 'search/movie', {
      query: query.name,
      ...(query.year === null ? {} : { year: String(query.year) }),
      language,
      // The catalog is the user's own: no film of theirs is left out of what they look up.
      include_adult: 'true',
      page: '1',
    });
    return list(answer['results']).flatMap((item) => {
      const film = foundFilm(item);
      return film === null ? [] : [film];
    });
  }

  /**
   * The shows called `query.name`, the likeliest first; begun in `query.year` when there is one.
   * TMDb answers 20 at a time: up to `pages` of them are read, while it has more.
   */
  async searchShows(
    key: string,
    query: LookupQuery,
    language: string,
    pages = 1,
  ): Promise<FoundFilm[]> {
    const shows: FoundFilm[] = [];
    for (let page = 1; page <= pages; page++) {
      const answer = await this.read(
        key,
        'search/tv',
        {
          query: query.name,
          ...(query.year === null ? {} : { first_air_date_year: String(query.year) }),
          language,
          include_adult: 'true',
          page: String(page),
        },
        'show',
      );
      for (const item of list(answer['results'])) {
        const show = foundShow(item);
        if (show !== null) {
          shows.push(show);
        }
      }
      if (page >= (whole(answer['total_pages']) ?? 1)) {
        break;
      }
    }
    return shows;
  }

  /** The film `tmdbId` with its directors, cast and titles. */
  async film(key: string, tmdbId: number, language: string): Promise<FilmRecord> {
    const answer = await this.read(key, `movie/${tmdbId}`, {
      language,
      append_to_response: 'credits,translations',
    });
    const film = foundFilm(answer);
    if (film === null) {
      throw new LookupError('failed', 'the film has no title');
    }
    const credits = record(answer['credits']);
    const cast = list(credits['cast'])
      // The first on the bill is number 0.
      .map((item, index) => ({
        item,
        order: Number.isFinite(item['order']) ? Number(item['order']) : index,
      }))
      .sort((a, b) => a.order - b.order)
      .flatMap(({ item }): FilmActor[] => {
        const who = person(item);
        return who === null ? [] : [{ ...who, character: text(item['character']) }];
      });
    const directors = list(credits['crew']).flatMap((item) => {
      const who = item['job'] === 'Director' ? person(item) : null;
      return who === null ? [] : [who];
    });
    return {
      tmdbId: film.tmdbId,
      title: film.title,
      originalTitle: film.originalTitle,
      year: film.year,
      posterPath: film.posterPath,
      imdbId: imdbId(answer['imdb_id']),
      runtimeMin: number(answer['runtime']),
      directors,
      cast: cast.slice(0, MAX_CAST),
      titles: translations(answer, 'title'),
    };
  }

  /**
   * The show `tmdbId` with who created it, its regular cast (those in most of its episodes), its
   * titles and the numbers of its seasons.
   */
  async show(key: string, tmdbId: number, language: string): Promise<ShowRecord> {
    const answer = await this.read(
      key,
      `tv/${tmdbId}`,
      { language, append_to_response: 'aggregate_credits,external_ids,translations' },
      'show',
    );
    const show = foundShow(answer);
    if (show === null) {
      throw new LookupError('failed', 'the show has no title', 'show');
    }
    const cast = list(record(answer['aggregate_credits'])['cast'])
      .map((item, index) => ({
        item,
        episodes: number(item['total_episode_count']) ?? 0,
        order: Number.isFinite(item['order']) ? Number(item['order']) : index,
      }))
      .sort((a, b) => (b.episodes === a.episodes ? a.order - b.order : b.episodes - a.episodes))
      .flatMap(({ item }): FilmActor[] => {
        const who = person(item);
        return who === null ? [] : [{ ...who, character: characters(item['roles']) }];
      });
    const creators = list(answer['created_by']).flatMap((item) => {
      const who = person(item);
      return who === null ? [] : [who];
    });
    const seasons = new Set(
      list(answer['seasons']).flatMap((item) => {
        const season = whole(item['season_number']);
        return season === null ? [] : [season];
      }),
    );
    return {
      tmdbId: show.tmdbId,
      title: show.title,
      originalTitle: show.originalTitle,
      year: show.year,
      posterPath: show.posterPath,
      imdbId: imdbId(record(answer['external_ids'])['imdb_id']),
      runtimeMin: Array.isArray(answer['episode_run_time'])
        ? (answer['episode_run_time'].map(number).find((minutes) => minutes !== null) ?? null)
        : null,
      directors: creators,
      cast: cast.slice(0, MAX_CAST),
      titles: translations(answer, 'name'),
      seasons: Array.from(seasons).sort((a, b) => a - b),
    };
  }

  /**
   * The episodes of `seasons` of show `tmdbId`, read as many seasons at once as TMDb takes. All
   * of the seasons of a show are read, so that what is asked says nothing of which ones the user
   * has.
   */
  async episodes(
    key: string,
    tmdbId: number,
    seasons: readonly number[],
    language: string,
  ): Promise<TmdbEpisode[]> {
    const episodes: TmdbEpisode[] = [];
    for (let start = 0; start < seasons.length; start += MAX_APPENDED) {
      const batch = seasons.slice(start, start + MAX_APPENDED);
      const answer = await this.read(
        key,
        `tv/${tmdbId}`,
        { language, append_to_response: batch.map((season) => `season/${season}`).join(',') },
        'show',
      );
      for (const season of batch) {
        for (const item of list(record(answer[`season/${season}`])['episodes'])) {
          const episode = tmdbEpisode(item, season);
          if (episode !== null) {
            episodes.push(episode);
          }
        }
      }
    }
    return episodes;
  }

  /** The picture at `path`, as TMDb gave the path, in one of `IMAGE_SIZES`. */
  async picture(path: string, size: string): Promise<Picture> {
    const kind = IMAGE_PATH.exec(path)?.[1];
    if (kind === undefined) {
      throw new LookupError('failed', 'not the address of a picture');
    }
    const response = await this.get(`${IMAGES}/${size}${path}`, {});
    const bytes = await readBoundedBytes(response, MAX_PICTURE_BYTES);
    return { bytes, kind };
  }

  private async read(
    key: string,
    path: string,
    parameters: Readonly<Record<string, string>>,
    subject: LookupSubject = 'film',
  ): Promise<Record<string, unknown>> {
    const url = new URL(`${API}/${path}`);
    for (const [name, value] of Object.entries(parameters)) {
      url.searchParams.set(name, value);
    }
    const headers: Record<string, string> = { Accept: 'application/json' };
    // A read access token is three parts joined by dots; an API key is one word.
    if (key.includes('.')) {
      headers['Authorization'] = `Bearer ${key}`;
    } else {
      url.searchParams.set('api_key', key);
    }
    const response = await this.get(url.toString(), headers, subject);
    const bytes = await readBoundedBytes(response, MAX_JSON_BYTES);
    try {
      return record(JSON.parse(new TextDecoder().decode(bytes)));
    } catch {
      throw new LookupError('failed', 'the answer cannot be read');
    }
  }

  private async get(
    url: string,
    headers: Readonly<Record<string, string>>,
    subject: LookupSubject = 'film',
  ): Promise<Response> {
    if (this.signal?.aborted === true) {
      throw new LookupError('unreachable');
    }
    let response: Response;
    const signal =
      this.signal === undefined
        ? AbortSignal.timeout(TIMEOUT_MS)
        : AbortSignal.any([AbortSignal.timeout(TIMEOUT_MS), this.signal]);
    try {
      response = await this.fetch(url, { headers, signal });
    } catch {
      // What `fetch` throws may quote the address, and the address may hold the key.
      throw new LookupError('unreachable');
    }
    if (response.ok) {
      return response;
    }
    switch (response.status) {
      case 401:
      case 403:
        throw new LookupError('refused');
      case 404:
        throw new LookupError('not-found', '', subject);
      case 429:
        throw new LookupError('busy', '', subject, parseRetryAfterMs(response.headers));
      default:
        throw new LookupError('failed', String(response.status));
    }
  }
}

function foundFilm(item: Record<string, unknown>): FoundFilm | null {
  return found(item, text(item['title']), text(item['original_title']), item['release_date']);
}

function foundShow(item: Record<string, unknown>): FoundFilm | null {
  return found(item, text(item['name']), text(item['original_name']), item['first_air_date']);
}

function found(
  item: Record<string, unknown>,
  title: string,
  original: string,
  date: unknown,
): FoundFilm | null {
  const tmdbId = number(item['id']);
  if (tmdbId === null || title === '') {
    return null;
  }
  const poster = text(item['poster_path']);
  return {
    tmdbId,
    title,
    originalTitle: original === '' ? title : original,
    year: number(/^(\d{4})-/.exec(text(date))?.[1]),
    overview: text(item['overview']),
    posterPath: IMAGE_PATH.test(poster) ? poster : null,
  };
}

function tmdbEpisode(item: Record<string, unknown>, season: number): TmdbEpisode | null {
  const tmdbId = number(item['id']);
  const episode = number(item['episode_number']);
  // An episode is in the season it was read with, whatever it says.
  if (tmdbId === null || episode === null || whole(item['season_number']) !== season) {
    return null;
  }
  return {
    tmdbId,
    season,
    number: episode,
    name: text(item['name']).trim(),
    aired: day(item['air_date']),
    runtimeMin: number(item['runtime']),
  };
}

function person(item: Record<string, unknown>): FilmPerson | null {
  const tmdbId = number(item['id']);
  const name = text(item['name']).trim();
  return tmdbId === null || name === '' ? null : { tmdbId, name };
}

/** Who someone plays in a show, the parts of most episodes first: `Arthur Bell / Owen Ward`. */
function characters(roles: unknown): string {
  return list(roles)
    .map((role) => ({
      character: text(role['character']).trim(),
      episodes: number(role['episode_count']) ?? 0,
    }))
    .filter((role) => role.character !== '')
    .sort((a, b) => b.episodes - a.episodes)
    .slice(0, 3)
    .map((role) => role.character)
    .join(' / ');
}

/** Its titles in other languages, by language code (`fr`, `en`): a film has a `title`, a show a `name`. */
function translations(
  answer: Record<string, unknown>,
  field: 'title' | 'name',
): Map<string, string> {
  const titles = new Map<string, string>();
  for (const item of list(record(answer['translations'])['translations'])) {
    const title = text(record(item['data'])[field]);
    const code = text(item['iso_639_1']);
    if (title !== '' && code !== '' && !titles.has(code)) {
      titles.set(code, title);
    }
  }
  return titles;
}

function imdbId(value: unknown): string | null {
  return /^tt\d+$/.exec(text(value))?.[0] ?? null;
}

/** `2014-05-08`, else none. */
function day(value: unknown): string | null {
  const date = text(value);
  return /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : null;
}

/** What a web service answers is not known to be what it should be: each value is checked. */
function record(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function list(value: unknown): Record<string, unknown>[] {
  return Array.isArray(value) ? value.map(record) : [];
}

function text(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function number(value: unknown): number | null {
  const parsed = typeof value === 'string' && value !== '' ? Number(value) : value;
  return typeof parsed === 'number' && Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

/** A whole number, 0 or more: the number of a season, where 0 is the specials. */
function whole(value: unknown): number | null {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : null;
}

/** Parses HTTP `Retry-After` (delta-seconds or HTTP-date) clamped to `[0, MAX_RETRY_AFTER_MS]`. */
function parseRetryAfterMs(headers: Headers): number | null {
  const header = headers.get('retry-after')?.trim() ?? '';
  if (header === '') {
    return null;
  }
  if (/^\d+$/.test(header)) {
    return Math.min(Number(header) * 1000, MAX_RETRY_AFTER_MS);
  }
  const timestamp = Date.parse(header);
  if (Number.isNaN(timestamp)) {
    return null;
  }
  return Math.max(0, Math.min(timestamp - Date.now(), MAX_RETRY_AFTER_MS));
}

/** Reads `response` up to `limit` bytes, rejecting oversized responses before buffering unbounded memory. */
async function readBoundedBytes(response: Response, limit: number): Promise<Uint8Array> {
  const declared = Number(response.headers.get('content-length') ?? '');
  if (Number.isFinite(declared) && declared > limit) {
    await response.body?.cancel();
    throw new LookupError('failed', 'the answer is too large');
  }
  const stream = response.body as ReadableStream<Uint8Array> | null;
  const reader = stream?.getReader();
  if (reader === undefined) {
    const buffer = new Uint8Array(await response.arrayBuffer());
    if (buffer.byteLength > limit) {
      throw new LookupError('failed', 'the answer is too large');
    }
    return buffer;
  }
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) {
      break;
    }
    total += value.byteLength;
    if (total > limit) {
      await reader.cancel();
      throw new LookupError('failed', 'the answer is too large');
    }
    chunks.push(value);
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return merged;
}
