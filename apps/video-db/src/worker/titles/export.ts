import type { ExportSummary } from '@shared/model';
import { PRODUCT_NAME } from '@shared/product';
import { renameSync, writeFileSync } from 'node:fs';
import type { Db } from '../database/database';

/** Bumped when what an export holds changes in a way that a reader must know of. */
export const EXPORT_VERSION = 1;

interface FolderRow {
  readonly id: number;
  readonly path: string;
  /** `films` or `series`. */
  readonly kind: string;
}

interface FileRow {
  readonly id: number;
  readonly folder: number;
  readonly path: string;
  readonly size: number;
  readonly modified: number;
  readonly signature: string | null;
  readonly missingSince: number | null;
  readonly durationMs: number | null;
  readonly width: number | null;
  readonly height: number | null;
  readonly videoCodec: string | null;
}

interface FilmRow {
  readonly id: number;
  readonly name: string;
  readonly nameSource: string;
  readonly year: number | null;
  readonly yearSource: string | null;
  readonly status: string;
  readonly seen: number;
  readonly rating: number | null;
  readonly note: string;
  readonly addedAt: number;
  readonly tmdbId: number | null;
  readonly imdbId: string | null;
  readonly runtimeMin: number | null;
  readonly poster: string | null;
  readonly lookedUpAt: number | null;
}

interface EpisodeRow {
  readonly showId: number;
  readonly season: number | null;
  readonly number: number | null;
  readonly aired: string | null;
}

const date = (ms: number | null): string | null =>
  ms === null ? null : new Date(ms).toISOString();

/**
 * Writes all of the catalogue to `file` as JSON that reads without the app: the folders, the files
 * with their signatures, the films with their names, credits and files, the shows with their
 * episodes and files, and the people known by other spellings. Nothing is left out:
 * what was typed by hand over the years must be safe outside the app too.
 *
 * The file is complete or not there: it is written beside its place, then put in it.
 */
export function exportCatalogue(
  db: Db,
  file: string,
  appVersion: string,
  now: number,
): ExportSummary {
  const all = <Row>(sql: string): Row[] => db.prepare<[], Row>(sql).all();
  const by = <Row extends { readonly titleId: number }>(rows: readonly Row[]): Map<number, Row[]> =>
    Map.groupBy(rows, (row) => row.titleId);

  const content = db.transaction(() => {
    const names = by(
      all<{ titleId: number; kind: string; name: string }>(
        'SELECT title_id AS titleId, kind, name FROM title_names ORDER BY id',
      ),
    );
    const credits = by(
      all<{ titleId: number; role: string; name: string; character: string; source: string }>(`
        SELECT c.title_id AS titleId, c.role, p.name, c.character, c.source
        FROM credits c JOIN people p ON p.id = c.person_id
        ORDER BY c.title_id, c.position, c.id`),
    );
    const links = by(
      all<{ titleId: number; file: number; extra: number; part: number | null; version: string }>(`
        SELECT title_id AS titleId, file_id AS file, extra, part, version
        FROM title_files ORDER BY title_id, extra, version, part, file_id`),
    );
    const columns = `t.id, t.name, t.name_source AS nameSource, t.year, t.year_source AS yearSource,
      t.status, t.seen, t.rating, t.note, t.created_at AS addedAt, t.tmdb_id AS tmdbId,
      t.imdb_id AS imdbId, t.runtime_min AS runtimeMin, t.poster, t.looked_up_at AS lookedUpAt`;
    const films = all<FilmRow>(
      `SELECT ${columns} FROM titles t WHERE t.kind = 'film' ORDER BY t.sort_key, t.id`,
    );
    const shows = all<FilmRow>(
      `SELECT ${columns} FROM titles t WHERE t.kind = 'show' ORDER BY t.sort_key, t.id`,
    );
    const episodes = Map.groupBy(
      all<FilmRow & EpisodeRow>(`
        SELECT ${columns}, e.show_id AS showId, e.season, e.number, e.aired
        FROM episodes e JOIN titles t ON t.id = e.title_id
        ORDER BY e.show_id, e.season IS NULL, e.season, e.number IS NULL, e.number, e.aired,
                 t.sort_key, t.id`),
      (row) => row.showId,
    );
    const filesOf = (titleId: number) =>
      (links.get(titleId) ?? []).map((link) => ({
        file: link.file,
        extra: link.extra !== 0,
        part: link.part,
        version: link.version,
      }));
    const files = all<FileRow>(`
      SELECT id, root_id AS folder, rel_path AS path, size, mtime_ms AS modified, signature,
             missing_since AS missingSince, duration_ms AS durationMs, width, height,
             video_codec AS videoCodec
      FROM files ORDER BY root_id, rel_path`);
    const spellings = Map.groupBy(
      all<{ personId: number; name: string }>(
        'SELECT person_id AS personId, name FROM person_names ORDER BY person_id, name_key',
      ),
      (row) => row.personId,
    );
    // Credits name people by the name they have; these are the other spellings typed or kept.
    const people = all<{ id: number; name: string; tmdbId: number | null }>(`
      SELECT id, name, tmdb_id AS tmdbId FROM people
      WHERE id IN (SELECT person_id FROM person_names) ORDER BY name_key, id`).map((person) => ({
      name: person.name,
      otherNames: (spellings.get(person.id) ?? []).map((spelling) => spelling.name),
      tmdbId: person.tmdbId,
    }));
    return {
      format: 'videodb-catalogue',
      version: EXPORT_VERSION,
      exportedAt: date(now),
      app: `${PRODUCT_NAME} ${appVersion}`,
      folders: all<FolderRow>('SELECT id, path, kind FROM roots ORDER BY id'),
      files: files.map((row) => ({
        ...row,
        modified: date(row.modified),
        missingSince: date(row.missingSince),
      })),
      films: films.map((film) => {
        const mine = credits.get(film.id) ?? [];
        const called = names.get(film.id) ?? [];
        return {
          id: film.id,
          name: film.name,
          originalName: called.find((each) => each.kind === 'original')?.name ?? null,
          otherNames: called.filter((each) => each.kind === 'other').map((each) => each.name),
          year: film.year,
          status: film.status,
          seen: film.seen !== 0,
          rating: film.rating,
          note: film.note,
          addedAt: date(film.addedAt),
          sources: { name: film.nameSource, year: film.yearSource },
          tmdbId: film.tmdbId,
          imdbId: film.imdbId,
          runtimeMin: film.runtimeMin,
          // The picture itself is in the folder of posters, beside the catalogue.
          poster: film.poster,
          lookedUpAt: date(film.lookedUpAt),
          directors: mine
            .filter((credit) => credit.role === 'director')
            .map(({ name, source }) => ({ name, source })),
          cast: mine
            .filter((credit) => credit.role === 'actor')
            .map(({ name, character, source }) => ({ name, character, source })),
          files: filesOf(film.id),
        };
      }),
      // A show's own files are its extras; an episode's, its copies and samples.
      shows: shows.map((show) => {
        const mine = credits.get(show.id) ?? [];
        const called = names.get(show.id) ?? [];
        return {
          id: show.id,
          name: show.name,
          originalName: called.find((each) => each.kind === 'original')?.name ?? null,
          otherNames: called.filter((each) => each.kind === 'other').map((each) => each.name),
          year: show.year,
          status: show.status,
          rating: show.rating,
          note: show.note,
          addedAt: date(show.addedAt),
          sources: { name: show.nameSource, year: show.yearSource },
          tmdbId: show.tmdbId,
          imdbId: show.imdbId,
          runtimeMin: show.runtimeMin,
          poster: show.poster,
          lookedUpAt: date(show.lookedUpAt),
          creators: mine
            .filter((credit) => credit.role === 'director')
            .map(({ name, source }) => ({ name, source })),
          cast: mine
            .filter((credit) => credit.role === 'actor')
            .map(({ name, character, source }) => ({ name, character, source })),
          files: filesOf(show.id),
          episodes: (episodes.get(show.id) ?? []).map((episode) => ({
            id: episode.id,
            season: episode.season,
            number: episode.number,
            aired: episode.aired,
            name: episode.name,
            // Titles read from file names before TMDb gave the one it has.
            otherNames: (names.get(episode.id) ?? []).map((each) => each.name),
            status: episode.status,
            seen: episode.seen !== 0,
            rating: episode.rating,
            note: episode.note,
            addedAt: date(episode.addedAt),
            sources: { name: episode.nameSource },
            tmdbId: episode.tmdbId,
            runtimeMin: episode.runtimeMin,
            lookedUpAt: date(episode.lookedUpAt),
            files: filesOf(episode.id),
          })),
        };
      }),
      people,
    };
  })();

  const partial = `${file}.part`;
  writeFileSync(partial, `${JSON.stringify(content, null, 2)}\n`);
  renameSync(partial, file);
  return {
    path: file,
    titles: content.films.length,
    shows: content.shows.length,
    files: content.files.length,
  };
}
