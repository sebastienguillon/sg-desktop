import { createLogger } from '@shared/log';
import type { LookupCandidate, LookupMiss, LookupQuery } from '@shared/model';
import { mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { ShowsRepository } from '../series/shows-repository';
import { nameKey } from '../text/fold';
import type { LookupData, TitleRecord, TitlesRepository } from '../titles/titles-repository';
import type { FilmRecord, LookupSubject, Tmdb } from './tmdb';
import { IMAGE_SIZES, LookupError } from './tmdb';

const log = createLogger('lookup');

/** The films a lookup proposes at most: the right one is among the first, or the search is wrong. */
const MAX_CANDIDATES = 8;

/**
 * The pages of shows that a show without a year is searched in, for its sure match: by a name
 * alone, a second show by exactly that name may come past the first 20.
 */
const SURE_SHOW_PAGES = 3;

/** Titles are kept in the language of lookups and in English, which most file names are in. */
const ENGLISH = 'en';

/** The film of TMDb that a film surely is, or why none surely is. */
export type SureMatch = { readonly tmdbId: number } | { readonly miss: LookupMiss };

export interface LookupServiceOptions {
  readonly titles: TitlesRepository;
  readonly shows: ShowsRepository;
  readonly tmdb: Tmdb;
  /** Where posters are kept; made when the first one is. */
  readonly postersDir: string;
  /** The language to ask TMDb for titles in, as `fr-FR`. */
  readonly language: () => string;
  readonly now: () => number;
}

/**
 * Looks films and shows up on TMDb, when the user asks and at no other time: one film or show, or
 * the films, or the shows, the user chose to look up together. A search sends the name and the
 * year of one film or show; nothing else of the catalogue ever goes out. The key is kept in
 * memory: the main process stores it, and gives it again at each start.
 */
export class LookupService {
  private readonly options: LookupServiceOptions;
  private key: string | null = null;

  constructor(options: LookupServiceOptions) {
    this.options = options;
  }

  /** A key is known: films can be looked up. */
  get ready(): boolean {
    return this.key !== null;
  }

  setKey(key: string | null): void {
    this.key = key === null || key.trim() === '' ? null : key.trim();
  }

  /** `null` when TMDb takes `key`, else why it does not. */
  async checkKey(key: string): Promise<string | null> {
    try {
      await this.options.tmdb.check(key.trim());
      return null;
    } catch (error) {
      return error instanceof LookupError ? error.message : 'The key could not be checked.';
    }
  }

  /**
   * The films of TMDb that film `id` may be, or the shows that show `id` may be, the likeliest
   * first. Searched by `query`, or by the name and year of the title; and by the name alone when
   * nothing has that name in that year, as the year of a file name is often one off.
   */
  async findMatches(id: number, query?: LookupQuery): Promise<LookupCandidate[]> {
    const { title, subject } = this.lookedUp(id);
    const key = this.requireKey(subject);
    const asked: LookupQuery = {
      name: (query?.name ?? title.name).trim(),
      year: query === undefined ? title.year : query.year,
    };
    if (asked.name === '') {
      return [];
    }
    const { tmdb, language } = this.options;
    const search = (question: LookupQuery) =>
      subject === 'show'
        ? tmdb.searchShows(key, question, language())
        : tmdb.search(key, question, language());
    let found = await search(asked);
    if (found.length === 0 && asked.year !== null) {
      found = await search({ name: asked.name, year: null });
    }
    return Promise.all(
      found.slice(0, MAX_CANDIDATES).map(async (film): Promise<LookupCandidate> => {
        const { posterPath, ...candidate } = film;
        return { ...candidate, poster: await this.smallPicture(posterPath) };
      }),
    );
  }

  /**
   * The film of TMDb that film `id` surely is: the one film TMDb has by exactly its name (as TMDb
   * gives its title, or as it was made) in exactly its year. Sends its name and year, once; a film
   * without a year is not sent.
   *
   * The show that show `id` surely is, likewise: the one show TMDb has by exactly its name, begun
   * in its year when it has one. A show without a year is sent by its name alone, and the first
   * pages of what TMDb finds are read, for a second show by that name to be seen.
   */
  async sureMatch(id: number): Promise<SureMatch> {
    const { title, subject } = this.lookedUp(id);
    const key = this.requireKey(subject);
    const { year } = title;
    if (year === null && subject === 'film') {
      return { miss: 'no-year' };
    }
    const name = nameKey(title.name);
    if (name === '') {
      return { miss: 'not-found' };
    }
    const { tmdb, language } = this.options;
    const question: LookupQuery = { name: title.name.trim(), year };
    const found =
      subject === 'show'
        ? await tmdb.searchShows(key, question, language(), year === null ? SURE_SHOW_PAGES : 1)
        : await tmdb.search(key, question, language());
    const exact = new Set(
      found
        .filter(
          (each) =>
            (year === null || each.year === year) &&
            (nameKey(each.title) === name || nameKey(each.originalTitle) === name),
        )
        .map((each) => each.tmdbId),
    );
    const [tmdbId] = exact;
    if (found.length === 0) {
      return { miss: 'not-found' };
    }
    if (tmdbId === undefined) {
      return { miss: 'no-exact' };
    }
    return exact.size === 1 ? { tmdbId } : { miss: 'several' };
  }

  /**
   * Makes film `id` the film `tmdbId`: reads it from TMDb with its poster, and gives the film what
   * it lacks (`TitlesRepository.applyLookup` says what stays). With `rename` the film takes the
   * title TMDb gives; without, it keeps its name, respelled as TMDb spells it when it is the same
   * name: `Arthur Bells Day Off` becomes `Arthur Bell's Day Off`, and no title is swapped
   * for its translation unasked. With `confirm`, the user chose the film: it is confirmed.
   *
   * A show is made the show `tmdbId` likewise; all of its seasons are then read, for its episodes
   * to take their titles (see `ShowsRepository.applyLookup`).
   */
  async applyMatch(id: number, tmdbId: number, rename: boolean, confirm = true): Promise<void> {
    const { title: current, subject } = this.lookedUp(id);
    const key = this.requireKey(subject);
    const { titles, shows, tmdb, language, now } = this.options;
    if (subject === 'show') {
      const show = await tmdb.show(key, tmdbId, language());
      const episodes = await tmdb.episodes(key, tmdbId, show.seasons, language());
      const data = await this.lookupData(current, show, rename);
      shows.applyLookup(id, data, episodes, now(), confirm);
      return;
    }
    const film = await tmdb.film(key, tmdbId, language());
    titles.applyLookup(id, await this.lookupData(current, film, rename), now(), confirm);
  }

  /** Deletes the poster file of a film that is taken out of the catalogue. */
  forget(poster: string | null): void {
    if (poster !== null) {
      rmSync(path.join(this.options.postersDir, poster), { force: true });
    }
  }

  /**
   * Film `fromId` became part of film `intoId`: its poster goes to that film when it has none, and
   * is deleted otherwise.
   */
  handOver(from: { readonly poster: string | null }, intoId: number): void {
    const into = this.options.titles.get(intoId);
    if (from.poster === null || into === undefined) {
      return;
    }
    if (into.poster !== null) {
      this.forget(from.poster);
      return;
    }
    const file = `${intoId}${path.extname(from.poster)}`;
    try {
      renameSync(
        path.join(this.options.postersDir, from.poster),
        path.join(this.options.postersDir, file),
      );
      this.options.titles.setPoster(intoId, file);
    } catch (error) {
      log.warn('Cannot keep the poster of a merged film:', error);
    }
  }

  /** The film or show `id`; a title of another kind is not looked up. */
  private lookedUp(id: number): { title: TitleRecord; subject: LookupSubject } {
    const title = this.options.titles.get(id);
    if (title?.kind === 'film' || title?.kind === 'show') {
      return { title, subject: title.kind };
    }
    throw new Error('This title is no longer in the catalogue.');
  }

  private requireKey(subject: LookupSubject): string {
    if (this.key === null) {
      throw new LookupError('no-key', '', subject);
    }
    return this.key;
  }

  /** What `found` gives title `current`, its poster downloaded (see `applyMatch`). */
  private async lookupData(
    current: TitleRecord,
    found: FilmRecord,
    rename: boolean,
  ): Promise<LookupData> {
    const language = this.options.language();
    const known = knownTitles(found, language);
    const typed = current.nameSource === 'user';
    const respelled = known.find(
      (title) => title !== current.name && nameKey(title) === nameKey(current.name),
    );
    const name = rename ? found.title : ((typed ? undefined : respelled) ?? null);
    const shown = nameKey(name ?? current.name);
    return {
      tmdbId: found.tmdbId,
      imdbId: found.imdbId,
      runtimeMin: found.runtimeMin,
      year: found.year,
      name,
      originalName: nameKey(found.originalTitle) === shown ? '' : found.originalTitle,
      otherNames: known.filter(
        (title) => nameKey(title) !== shown && nameKey(title) !== nameKey(found.originalTitle),
      ),
      directors: found.directors,
      cast: found.cast,
      poster: await this.savePoster(current.id, current.poster, found.posterPath),
    };
  }

  /** A small picture for the list of candidates, as a `data:` URL; none when it cannot be had. */
  private async smallPicture(posterPath: string | null): Promise<string | null> {
    if (posterPath === null) {
      return null;
    }
    try {
      const { bytes, kind } = await this.options.tmdb.picture(posterPath, IMAGE_SIZES.small);
      const type = kind === 'jpg' ? 'jpeg' : kind;
      return `data:image/${type};base64,${Buffer.from(bytes).toString('base64')}`;
    } catch {
      return null;
    }
  }

  /**
   * Downloads the poster of a film and puts it in place of the one it had. Resolves with its file
   * name, or with the one it had when the new one cannot be had: a film is not left without a
   * poster for a download that failed.
   */
  private async savePoster(
    id: number,
    current: string | null,
    posterPath: string | null,
  ): Promise<string | null> {
    if (posterPath === null) {
      this.forget(current);
      return null;
    }
    const { postersDir, tmdb } = this.options;
    try {
      const { bytes, kind } = await tmdb.picture(posterPath, IMAGE_SIZES.poster);
      const file = `${id}.${kind}`;
      mkdirSync(postersDir, { recursive: true });
      // Complete or not there: written beside its place, then put in it.
      const partial = path.join(postersDir, `${file}.part`);
      writeFileSync(partial, bytes);
      renameSync(partial, path.join(postersDir, file));
      if (current !== null && current !== file) {
        this.forget(current);
      }
      return file;
    } catch (error) {
      log.warn('Cannot download a poster:', error instanceof Error ? error.message : error);
      return current;
    }
  }
}

/** The titles the film is found by: as TMDb gives it, where it was made, and in English. */
function knownTitles(film: FilmRecord, language: string): string[] {
  const titles = [
    film.title,
    film.originalTitle,
    film.titles.get(language.slice(0, 2)) ?? '',
    film.titles.get(ENGLISH) ?? '',
  ];
  const seen = new Set<string>();
  return titles.filter((title) => {
    const key = nameKey(title);
    if (key === '' || seen.has(key)) {
      return false;
    }
    seen.add(key);
    return true;
  });
}
