import type { Availability, EpisodePatch, ShowSummary, Source, TitleStatus } from '@shared/model';
import type { Db } from '../database/database';
import { jsonIds } from '../database/database';
import type { TmdbEpisode } from '../lookup/tmdb';
import type { LookupData, TitlesRepository } from '../titles/titles-repository';
import type { PlaceToMatch } from './match-episodes';
import { matchEpisodes, titleOnTmdb } from './match-episodes';

/** Where an episode is in its show. */
export interface EpisodePlace {
  readonly titleId: number;
  readonly showId: number;
  readonly season: number | null;
  readonly number: number | null;
  readonly aired: string | null;
}

/** An episode as the catalog stores it, without its files. */
export interface EpisodeRecord extends EpisodePlace {
  readonly name: string;
  readonly nameSource: Source;
  readonly status: TitleStatus;
  readonly seen: boolean;
  readonly rating: number | null;
  readonly note: string;
  /** When the lookup of its show last found it on TMDb. */
  readonly lookedUpAt: number | null;
}

export interface NewEpisode {
  readonly season: number | null;
  readonly number: number | null;
  readonly aired: string | null;
  readonly name: string;
  readonly nameSource: Source;
}

/** A show, as a new file finds the show it is an episode of. */
export interface KnownShow {
  readonly id: number;
  readonly name: string;
  readonly year: number | null;
}

interface EpisodeRow extends Omit<EpisodeRecord, 'seen'> {
  readonly seen: number;
}

interface SummaryRow {
  readonly id: number;
  readonly name: string;
  readonly year: number | null;
  readonly status: TitleStatus;
  readonly rating: number | null;
  readonly addedAt: number;
  readonly episodes: number;
  readonly seen: number;
  readonly seasons: number;
  readonly copies: number;
  readonly present: number;
}

interface EpisodeTextRow {
  readonly showId: number;
  readonly season: number | null;
  readonly number: number | null;
  readonly aired: string | null;
  readonly name: string;
  readonly names: string;
}

const PLACE_COLUMNS = 'e.title_id AS titleId, e.show_id AS showId, e.season, e.number, e.aired';
const EPISODE_COLUMNS = `${PLACE_COLUMNS}, t.name, t.name_source AS nameSource, t.status, t.seen,
  t.rating, t.note, t.looked_up_at AS lookedUpAt`;
/** Specials first, then by season, the episodes without one last; by number, day, then name. */
const EPISODE_ORDER = `e.season IS NULL, e.season, e.number IS NULL, e.number, e.aired, t.sort_key,
  t.id`;

function prepareStatements(db: Db) {
  return {
    count: db.prepare<[], number>(`SELECT COUNT(*) FROM titles WHERE kind = 'show'`).pluck(),
    shows: db.prepare<[], KnownShow>(`SELECT id, name, year FROM titles WHERE kind = 'show'`),
    places: db.prepare<[], EpisodePlace>(`SELECT ${PLACE_COLUMNS} FROM episodes e`),
    placesWithNames: db.prepare<[], EpisodePlace & { readonly name: string }>(
      `SELECT ${PLACE_COLUMNS}, t.name FROM episodes e JOIN titles t ON t.id = e.title_id`,
    ),
    /** The places of the episodes of a show, with their names: their other names as JSON. */
    toMatch: db.prepare<[number], EpisodePlace & { name: string; otherNames: string }>(`
      SELECT ${PLACE_COLUMNS}, t.name,
        (SELECT json_group_array(n.name) FROM title_names n WHERE n.title_id = e.title_id)
          AS otherNames
      FROM episodes e JOIN titles t ON t.id = e.title_id WHERE e.show_id = ?`),
    place: db.prepare<[number], EpisodePlace>(
      `SELECT ${PLACE_COLUMNS} FROM episodes e WHERE e.title_id = ?`,
    ),
    insert: db.prepare<{
      titleId: number;
      showId: number;
      season: number | null;
      number: number | null;
      aired: string | null;
    }>(`
      INSERT INTO episodes (title_id, show_id, season, number, aired)
      VALUES (@titleId, @showId, @season, @number, @aired)`),
    setPlace: db.prepare<[number | null, number | null, string | null, number]>(
      'UPDATE episodes SET season = ?, number = ?, aired = ? WHERE title_id = ?',
    ),
    move: db.prepare<[number, number]>('UPDATE episodes SET show_id = ? WHERE title_id = ?'),
    clearName: db.prepare<[number]>(
      `UPDATE titles SET name = '', sort_key = '', name_source = 'user' WHERE id = ?`,
    ),
    episodes: db.prepare<[number], EpisodeRow>(`
      SELECT ${EPISODE_COLUMNS} FROM episodes e JOIN titles t ON t.id = e.title_id
      WHERE e.show_id = ? ORDER BY ${EPISODE_ORDER}`),
    episode: db.prepare<[number], EpisodeRow>(`
      SELECT ${EPISODE_COLUMNS} FROM episodes e JOIN titles t ON t.id = e.title_id
      WHERE e.title_id = ?`),
    setSeen: db.prepare<[number, number, string]>(`
      UPDATE titles SET seen = ?, updated_at = ?
      WHERE kind = 'episode' AND id IN (SELECT value FROM json_each(?))`),
    /** Shows with neither an episode nor a file of their own. */
    empty: db
      .prepare<[string], number>(
        `
      SELECT s.id FROM titles s
      WHERE s.kind = 'show' AND s.id IN (SELECT value FROM json_each(?))
        AND NOT EXISTS (SELECT 1 FROM episodes e WHERE e.show_id = s.id)
        AND NOT EXISTS (SELECT 1 FROM title_files l WHERE l.title_id = s.id)`,
      )
      .pluck(),
    summaries: db.prepare<[string], SummaryRow>(`
      SELECT s.id, s.name, s.year, s.status, s.rating, s.created_at AS addedAt,
        (SELECT COUNT(*) FROM episodes e WHERE e.show_id = s.id) AS episodes,
        (SELECT COUNT(*) FROM episodes e JOIN titles t ON t.id = e.title_id
         WHERE e.show_id = s.id AND t.seen = 1) AS seen,
        (SELECT COUNT(DISTINCT e.season) FROM episodes e
         WHERE e.show_id = s.id AND e.season > 0) AS seasons,
        (SELECT COUNT(*) FROM episodes e JOIN title_files l ON l.title_id = e.title_id
         WHERE e.show_id = s.id AND l.extra = 0) AS copies,
        (SELECT COUNT(*) FROM episodes e JOIN title_files l ON l.title_id = e.title_id
         JOIN files f ON f.id = l.file_id
         WHERE e.show_id = s.id AND l.extra = 0 AND f.missing_since IS NULL) AS present
      FROM titles s WHERE s.kind = 'show' AND s.id IN (SELECT value FROM json_each(?))`),
    showNames: db.prepare<[string], { id: number; names: string }>(`
      SELECT title_id AS id, names FROM title_text
      WHERE title_id IN (SELECT value FROM json_each(?))`),
    episodeTexts: db.prepare<[string], EpisodeTextRow>(`
      SELECT e.show_id AS showId, e.season, e.number, e.aired, t.name, x.names
      FROM episodes e JOIN titles t ON t.id = e.title_id JOIN title_text x ON x.title_id = t.id
      WHERE e.show_id IN (SELECT value FROM json_each(?))
      ORDER BY ${EPISODE_ORDER}`),
  };
}

/**
 * The shows of the series folders and their episodes. A show and an episode are titles (see
 * `TitlesRepository`, which keeps their names, notes and files); this keeps where each episode is in
 * its show. Callers wrap several calls in a transaction.
 */
export class ShowsRepository {
  private readonly db: Db;
  private readonly titles: TitlesRepository;
  private readonly statements: ReturnType<typeof prepareStatements>;

  constructor(db: Db, titles: TitlesRepository) {
    this.db = db;
    this.titles = titles;
    this.statements = prepareStatements(db);
  }

  count(): number {
    return this.statements.count.get() ?? 0;
  }

  /** Every show: how the files of a later scan find the show they are episodes of. */
  shows(): KnownShow[] {
    return this.statements.shows.all();
  }

  /** Where every episode is: how the files of a later scan find the episode they are a copy of. */
  places(): EpisodePlace[] {
    return this.statements.places.all();
  }

  /** Where every episode is, together with its stored title, for O(1) proposer indexing. */
  placesWithNames(): (EpisodePlace & { readonly name: string })[] {
    return this.statements.placesWithNames.all();
  }

  place(id: number): EpisodePlace | undefined {
    return this.statements.place.get(id);
  }

  createShow(name: string, nameSource: Source, year: number | null, now: number): number {
    return this.titles.create({ kind: 'show', name, nameSource, year }, now);
  }

  createEpisode(showId: number, episode: NewEpisode, now: number): number {
    return this.db.transaction((): number => {
      const id = this.titles.create(
        { kind: 'episode', name: episode.name, nameSource: episode.nameSource, year: null },
        now,
        false,
      );
      this.statements.insert.run({
        titleId: id,
        showId,
        season: validNumber(episode.season),
        number: validNumber(episode.number),
        aired: validDay(episode.aired),
      });
      this.titles.index(id);
      return id;
    })();
  }

  episode(id: number): EpisodeRecord | undefined {
    const row = this.statements.episode.get(id);
    return row === undefined ? undefined : { ...row, seen: row.seen !== 0 };
  }

  /** The episodes of a show, in the order of `EPISODE_ORDER`. */
  episodes(showId: number): EpisodeRecord[] {
    return this.statements.episodes.all(showId).map((row) => ({ ...row, seen: row.seen !== 0 }));
  }

  /**
   * Applies what the user typed of an episode. An empty name is kept: an episode may have none. A
   * new place or name confirms it.
   */
  updateEpisode(id: number, patch: EpisodePatch, now: number): void {
    this.db.transaction(() => {
      const current = this.episode(id);
      if (current === undefined) {
        throw new Error('This episode is no longer in the catalog.');
      }
      const place = {
        season: patch.season === undefined ? current.season : validNumber(patch.season),
        number: patch.number === undefined ? current.number : validNumber(patch.number),
        aired: patch.aired === undefined ? current.aired : validDay(patch.aired),
      };
      const moved =
        place.season !== current.season ||
        place.number !== current.number ||
        place.aired !== current.aired;
      if (moved) {
        this.statements.setPlace.run(place.season, place.number, place.aired, id);
      }
      const name = patch.name?.trim();
      const renamed = name !== undefined && name !== current.name;
      if (renamed && name === '') {
        // `TitlesRepository.update` passes an empty name over: an episode may have none.
        this.statements.clearName.run(id);
      }
      this.titles.update(
        id,
        {
          ...(renamed && name !== '' ? { name } : {}),
          ...(patch.seen === undefined ? {} : { seen: patch.seen }),
          ...(patch.rating === undefined ? {} : { rating: patch.rating }),
          ...(patch.note === undefined ? {} : { note: patch.note }),
          ...(moved || renamed ? { status: 'confirmed' as const } : {}),
        },
        now,
      );
    })();
  }

  setSeen(ids: readonly number[], seen: boolean, now: number): void {
    this.statements.setSeen.run(seen ? 1 : 0, now, jsonIds(ids));
  }

  /**
   * Says that show `id` is the one a lookup found, and gives it what the lookup knows, as
   * `TitlesRepository.applyLookup` does a film. Each of its episodes that TMDb has (see
   * `matchEpisodes`) takes its title, and the day it was on when it had none; the others are
   * marked as not found. An episode without a season found by its number or its title takes the
   * season and number TMDb gives it: `084 - The Umbrella` becomes S06E01. One placed by its day
   * keeps its place. With `confirm` the user chose the show: it is confirmed.
   */
  applyLookup(
    id: number,
    data: LookupData,
    episodes: readonly TmdbEpisode[],
    now: number,
    confirm = true,
  ): void {
    this.db.transaction(() => {
      this.titles.applyLookup(id, data, now, confirm);
      const places = this.statements.toMatch
        .all(id)
        .map(({ name, otherNames, ...place }): PlaceToMatch => ({
          ...place,
          names: [name, ...namesIn(otherNames)],
        }));
      const matches = matchEpisodes(places, episodes);
      for (const place of places) {
        const match = matches.get(place.titleId);
        const found = match?.episode;
        this.titles.lookUpEpisode(
          place.titleId,
          found === undefined
            ? null
            : { tmdbId: found.tmdbId, name: titleOnTmdb(found), runtimeMin: found.runtimeMin },
          now,
        );
        if (found === undefined) {
          continue;
        }
        const placed = match?.by === 'number' || match?.by === 'title';
        const season = placed ? found.season : place.season;
        const number = placed ? found.number : place.number;
        // The day of an episode placed by its number says when it was on, and places nothing.
        const aired = place.aired ?? (number === null ? null : found.aired);
        if (season !== place.season || number !== place.number || aired !== place.aired) {
          this.statements.setPlace.run(season, number, aired, place.titleId);
        }
      }
    })();
  }

  /**
   * Gives episodes `ids` to show `showId`, where they are found by its name from now on. Shows that
   * this leaves with neither an episode nor a file of their own go: resolves with the files of
   * their posters, for the caller to delete.
   */
  moveEpisodes(ids: readonly number[], showId: number): string[] {
    return this.db.transaction((): string[] => {
      const left = new Set<number>();
      for (const id of ids) {
        const place = this.place(id);
        if (place === undefined || place.showId === showId) {
          continue;
        }
        left.add(place.showId);
        this.statements.move.run(showId, id);
        this.titles.index(id);
      }
      const posters: string[] = [];
      for (const empty of this.statements.empty.all(jsonIds(Array.from(left)))) {
        const poster = this.titles.get(empty)?.poster ?? null;
        if (poster !== null) {
          posters.push(poster);
        }
        this.titles.delete(empty);
      }
      return posters;
    })();
  }

  /**
   * Rows of the list of shows. `words` are the folded words the list was searched with: a show
   * found by none of its names says which episode it was found by.
   */
  summaries(ids: readonly number[], words: readonly string[]): ShowSummary[] {
    const json = jsonIds(ids);
    const names = new Map(this.statements.showNames.all(json).map((row) => [row.id, row.names]));
    const elsewhere = new Map(
      ids.map((id) => [id, words.filter((word) => !(names.get(id) ?? '').includes(word))]),
    );
    const searched = ids.filter((id) => (elsewhere.get(id) ?? []).length > 0);
    const texts = Map.groupBy(
      searched.length === 0 ? [] : this.statements.episodeTexts.all(jsonIds(searched)),
      (row) => row.showId,
    );
    return this.statements.summaries.all(json).map((row): ShowSummary => {
      let availability: Availability = 'none';
      if (row.copies > 0) {
        availability = row.present > 0 ? 'present' : 'missing';
      }
      const missing = elsewhere.get(row.id) ?? [];
      const found = (texts.get(row.id) ?? []).find((text) =>
        missing.every((word) => text.names.includes(word)),
      );
      return {
        id: row.id,
        name: row.name,
        year: row.year,
        status: row.status,
        rating: row.rating,
        episodes: row.episodes,
        seen: row.seen,
        seasons: row.seasons,
        availability,
        addedAt: row.addedAt,
        match: found === undefined ? null : episodeLabel(found),
      };
    });
  }
}

/** `S05E20 The Rainstorms`, `2014-05-08 Clara Novak`, `Special`: an episode in a few words. */
export function episodeLabel(episode: {
  readonly season: number | null;
  readonly number: number | null;
  readonly aired: string | null;
  readonly name: string;
}): string {
  return [episodeCode(episode), episode.name].filter((part) => part !== '').join(' ');
}

/**
 * `S05E20`, `E84`, `2014-05-08`, `S05`; empty for an episode placed nowhere. An episode numbered
 * is told by its number, one numbered by day by its day.
 */
export function episodeCode(episode: {
  readonly season: number | null;
  readonly number: number | null;
  readonly aired: string | null;
}): string {
  const season = episode.season === null ? '' : `S${String(episode.season).padStart(2, '0')}`;
  if (episode.number !== null) {
    return `${season}E${String(episode.number).padStart(2, '0')}`;
  }
  return episode.aired ?? season;
}

/** A season or a number: a whole number from 0 to 9999, else none. */
function validNumber(value: number | null): number | null {
  return value !== null && Number.isInteger(value) && value >= 0 && value <= 9999 ? value : null;
}

/** A day written `YYYY-MM-DD`, else none. */
function validDay(value: string | null): string | null {
  return value !== null && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : null;
}

/** The names of a JSON array, as SQLite's `json_group_array` writes it. */
function namesIn(json: string): string[] {
  const names: unknown = JSON.parse(json);
  return Array.isArray(names)
    ? names.filter((name: unknown): name is string => typeof name === 'string')
    : [];
}
