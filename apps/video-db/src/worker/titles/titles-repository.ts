import type {
  Availability,
  Credit,
  CreditRole,
  LookupMiss,
  Source,
  TitleFilePatch,
  TitlePatch,
  TitleStatus,
  TitleSummary,
} from '@shared/model';
import { MAX_CAST } from '@shared/model';
import type { Db } from '../database/database';
import { jsonIds } from '../database/database';
import { foldText } from '../text/fold';

/** What a title is: a film, a show of the series folders, or an episode of one. */
export type TitleKind = 'film' | 'show' | 'episode';

/** A title as the catalog stores it, without its names, credits and files. */
export interface TitleRecord {
  readonly id: number;
  readonly kind: TitleKind;
  readonly name: string;
  readonly nameSource: Source;
  readonly year: number | null;
  readonly yearSource: Source | null;
  readonly status: TitleStatus;
  readonly seen: boolean;
  readonly rating: number | null;
  readonly note: string;
  readonly createdAt: number;
  readonly tmdbId: number | null;
  readonly imdbId: string | null;
  readonly runtimeMin: number | null;
  /** The file of its poster in the folder of posters. */
  readonly poster: string | null;
  readonly lookedUpAt: number | null;
  /** Why a lookup of many films left it to be looked up by hand. */
  readonly lookupMiss: LookupMiss | null;
}

/** Someone a lookup credits: their id on TMDb tells them from another of the same name. */
export interface LookedUpPerson {
  readonly tmdbId: number;
  readonly name: string;
  /** Who they play; left out for a director. */
  readonly character?: string;
}

/** What a lookup gives a film. */
export interface LookupData {
  readonly tmdbId: number;
  readonly imdbId: string | null;
  readonly runtimeMin: number | null;
  readonly year: number | null;
  /** The name the film takes; `null` to keep the one it has. */
  readonly name: string | null;
  /** Its title where it was made; empty when that is the name it has. */
  readonly originalName: string;
  readonly otherNames: readonly string[];
  readonly directors: readonly LookedUpPerson[];
  readonly cast: readonly LookedUpPerson[];
  readonly poster: string | null;
}

/** What the lookup of a show gives one of its episodes. */
export interface LookedUpEpisode {
  /** Of the episode on TMDb. */
  readonly tmdbId: number;
  /** Its title on TMDb; empty when TMDb has none worth having. */
  readonly name: string;
  readonly runtimeMin: number | null;
}

/** What a file is to a film. */
export interface LinkRecord {
  readonly titleId: number;
  readonly fileId: number;
  readonly extra: boolean;
  readonly part: number | null;
  readonly version: string;
}

export interface NewTitle {
  /** A film unless said. */
  readonly kind?: TitleKind;
  readonly name: string;
  readonly nameSource: Source;
  readonly year: number | null;
}

/** A name a film goes by, and its year: how a new file finds the film it is a copy of. */
export interface KnownName {
  readonly titleId: number;
  readonly name: string;
  readonly year: number | null;
}

interface TitleRow extends Omit<TitleRecord, 'seen'> {
  readonly seen: number;
}

interface LinkRow extends Omit<LinkRecord, 'extra'> {
  readonly extra: number;
}

interface SummaryLinkRow extends LinkRow {
  readonly durationMs: number | null;
  readonly missing: number;
}

interface CreditRow {
  readonly titleId: number;
  readonly role: CreditRole;
  readonly name: string;
  readonly character: string;
  readonly source: Source;
}

const FIRST_YEAR = 1870;
const LAST_YEAR = 2100;

const TITLE_COLUMNS = `
  id, kind, name, name_source AS nameSource, year, year_source AS yearSource, status, seen, rating,
  note, created_at AS createdAt, tmdb_id AS tmdbId, imdb_id AS imdbId, runtime_min AS runtimeMin,
  poster, looked_up_at AS lookedUpAt, lookup_miss AS lookupMiss`;
const LINK_COLUMNS = 'title_id AS titleId, file_id AS fileId, extra, part, version';

function prepareStatements(db: Db) {
  return {
    get: db.prepare<[number], TitleRow>(`SELECT ${TITLE_COLUMNS} FROM titles WHERE id = ?`),
    some: db.prepare<[string], TitleRow>(
      `SELECT ${TITLE_COLUMNS} FROM titles WHERE id IN (SELECT value FROM json_each(?))`,
    ),
    count: db.prepare<[], number>(`SELECT COUNT(*) FROM titles WHERE kind = 'film'`).pluck(),
    insert: db.prepare<{
      kind: TitleKind;
      name: string;
      nameSource: Source;
      sortKey: string;
      year: number | null;
      yearSource: Source | null;
      now: number;
    }>(`
      INSERT INTO titles (kind, name, name_source, sort_key, year, year_source, created_at, updated_at)
      VALUES (@kind, @name, @nameSource, @sortKey, @year, @yearSource, @now, @now)`),
    episodesOf: db
      .prepare<[number], number>('SELECT title_id FROM episodes WHERE show_id = ?')
      .pluck(),
    showOf: db
      .prepare<[number], string>(
        'SELECT s.name FROM episodes e JOIN titles s ON s.id = e.show_id WHERE e.title_id = ?',
      )
      .pluck(),
    deleteEpisodeTexts: db.prepare<[number]>(
      'DELETE FROM title_text WHERE title_id IN (SELECT title_id FROM episodes WHERE show_id = ?)',
    ),
    deleteEpisodes: db.prepare<[number]>(
      'DELETE FROM titles WHERE id IN (SELECT title_id FROM episodes WHERE show_id = ?)',
    ),
    setName: db.prepare<[string, string, Source, number]>(
      'UPDATE titles SET name = ?, sort_key = ?, name_source = ? WHERE id = ?',
    ),
    setLookup: db.prepare<{
      id: number;
      tmdbId: number | null;
      imdbId: string | null;
      runtimeMin: number | null;
      lookedUpAt: number | null;
    }>(`
      UPDATE titles
      SET tmdb_id = @tmdbId, imdb_id = @imdbId, runtime_min = @runtimeMin,
          looked_up_at = @lookedUpAt
      WHERE id = @id`),
    setPoster: db.prepare<[string | null, number]>('UPDATE titles SET poster = ? WHERE id = ?'),
    setLookupMiss: db.prepare<[LookupMiss | null, number]>(
      'UPDATE titles SET lookup_miss = ? WHERE id = ?',
    ),
    setYear: db.prepare<[number | null, Source | null, number]>(
      'UPDATE titles SET year = ?, year_source = ? WHERE id = ?',
    ),
    setStatus: db.prepare<[TitleStatus, number]>('UPDATE titles SET status = ? WHERE id = ?'),
    setSeen: db.prepare<[number, number]>('UPDATE titles SET seen = ? WHERE id = ?'),
    setRating: db.prepare<[number | null, number]>('UPDATE titles SET rating = ? WHERE id = ?'),
    setNote: db.prepare<[string, number]>('UPDATE titles SET note = ? WHERE id = ?'),
    touch: db.prepare<[number, number]>('UPDATE titles SET updated_at = ? WHERE id = ?'),
    delete: db.prepare<[number]>('DELETE FROM titles WHERE id = ?'),

    names: db.prepare<[number], { kind: 'original' | 'other'; name: string }>(
      'SELECT kind, name FROM title_names WHERE title_id = ? ORDER BY id',
    ),
    insertName: db.prepare<[number, 'original' | 'other', string, Source]>(
      'INSERT INTO title_names (title_id, kind, name, source) VALUES (?, ?, ?, ?)',
    ),
    deleteNames: db.prepare<[number, 'original' | 'other']>(
      'DELETE FROM title_names WHERE title_id = ? AND kind = ?',
    ),
    moveNames: db.prepare<[number, number]>(
      `UPDATE title_names SET title_id = ?, kind = 'other' WHERE title_id = ?`,
    ),
    typedOriginal: db
      .prepare<[number], number>(
        `SELECT COUNT(*) FROM title_names
         WHERE title_id = ? AND kind = 'original' AND source = 'user'`,
      )
      .pluck(),
    deleteLookedUpNames: db.prepare<[number]>(
      `DELETE FROM title_names WHERE title_id = ? AND source = 'tmdb'`,
    ),
    knownNames: db.prepare<[], KnownName>(`
      SELECT id AS titleId, name, year FROM titles WHERE kind = 'film'
      UNION ALL
      SELECT n.title_id, n.name, t.year FROM title_names n JOIN titles t ON t.id = n.title_id
      WHERE t.kind = 'film'`),

    // By the name a person has, else by one of their other spellings.
    person: db
      .prepare<[string, string], number>(
        `SELECT id FROM (
           SELECT id, 0 AS rank FROM people WHERE name_key = ?
           UNION ALL
           SELECT person_id, 1 FROM person_names WHERE name_key = ?
         ) ORDER BY rank, id LIMIT 1`,
      )
      .pluck(),
    insertPerson: db.prepare<[string, string, number | null]>(
      'INSERT INTO people (name, name_key, tmdb_id) VALUES (?, ?, ?)',
    ),
    // The person TMDb knows by that id, or the one a person it knew so was made one with.
    personOnTmdb: db
      .prepare<[number, number], number>(
        `SELECT id FROM (
           SELECT id, 0 AS rank FROM people WHERE tmdb_id = ?
           UNION ALL
           SELECT person_id, 1 FROM people_merged WHERE tmdb_id = ?
         ) ORDER BY rank, id LIMIT 1`,
      )
      .pluck(),
    personOffTmdb: db.prepare<[string, string], { id: number; byOtherName: number }>(
      `SELECT id, byOtherName FROM (
         SELECT id, 0 AS byOtherName FROM people WHERE name_key = ? AND tmdb_id IS NULL
         UNION ALL
         SELECT p.id, 1 FROM person_names n JOIN people p ON p.id = n.person_id
         WHERE n.name_key = ? AND p.tmdb_id IS NULL
       ) ORDER BY byOtherName, id LIMIT 1`,
    ),
    identifyPerson: db.prepare<[number, string, number]>(
      'UPDATE people SET tmdb_id = ?, name = ? WHERE id = ?',
    ),
    identifyPersonOnly: db.prepare<[number, number]>('UPDATE people SET tmdb_id = ? WHERE id = ?'),
    countCreditsFrom: db
      .prepare<[number, CreditRole, Source], number>(
        'SELECT COUNT(*) FROM credits WHERE title_id = ? AND role = ? AND source = ?',
      )
      .pluck(),
    creditPeople: db
      .prepare<[number], number>('SELECT DISTINCT person_id FROM credits WHERE title_id = ?')
      .pluck(),
    showCreditPeople: db
      .prepare<[number, number], number>(
        `SELECT DISTINCT person_id FROM credits
         WHERE title_id = ? OR title_id IN (SELECT title_id FROM episodes WHERE show_id = ?)`,
      )
      .pluck(),
    forgetSpecificPeople: db.prepare<[string]>(
      `DELETE FROM people
       WHERE id IN (SELECT value FROM json_each(?))
         AND NOT EXISTS (SELECT 1 FROM credits c WHERE c.person_id = people.id)`,
    ),
    suggestPeopleFts: db
      .prepare<[string], string>(
        `
      SELECT p.name FROM people p
      WHERE p.id IN (SELECT rowid FROM people_fts WHERE people_fts MATCH ?)
      ORDER BY (SELECT COUNT(*) FROM credits c WHERE c.person_id = p.id) DESC, p.name
      LIMIT 12`,
      )
      .pluck(),
    suggestPeopleLike: db
      .prepare<[string, string], string>(
        `
      SELECT p.name FROM people p
      WHERE p.name_key LIKE ? ESCAPE '\\'
         OR EXISTS (SELECT 1 FROM person_names n
                    WHERE n.person_id = p.id AND n.name_key LIKE ? ESCAPE '\\')
      ORDER BY (SELECT COUNT(*) FROM credits c WHERE c.person_id = p.id) DESC, p.name
      LIMIT 12`,
      )
      .pluck(),
    dropRepeatedNames: db.prepare<{ id: number }>(`
      DELETE FROM title_names
      WHERE title_id = @id AND (
        lower(name) = (SELECT lower(name) FROM titles WHERE id = @id)
        OR id NOT IN (
          SELECT MIN(id) FROM title_names WHERE title_id = @id GROUP BY lower(name)
        ))`),
    // The other spellings of the people a title credits, to find it by them too.
    otherNamesOfCredits: db.prepare<[number], { role: CreditRole; name: string }>(`
      SELECT c.role, n.name FROM credits c JOIN person_names n ON n.person_id = c.person_id
      WHERE c.title_id = ? ORDER BY c.role = 'actor', c.position, c.id, n.name_key`),

    credits: db.prepare<[string], CreditRow>(`
      SELECT c.title_id AS titleId, c.role, p.name, c.character, c.source
      FROM credits c JOIN people p ON p.id = c.person_id
      WHERE c.title_id IN (SELECT value FROM json_each(?))
      ORDER BY c.title_id, c.role = 'actor', c.position, c.id`),
    insertCredit: db.prepare<{
      titleId: number;
      personId: number;
      role: CreditRole;
      character: string;
      position: number;
      source: Source;
    }>(`
      INSERT INTO credits (title_id, person_id, role, character, position, source)
      VALUES (@titleId, @personId, @role, @character, @position, @source)`),
    deleteCredits: db.prepare<[number]>('DELETE FROM credits WHERE title_id = ?'),
    deleteCreditsOf: db.prepare<[number, CreditRole]>(
      'DELETE FROM credits WHERE title_id = ? AND role = ?',
    ),
    moveCredits: db.prepare<[number, number, CreditRole]>(
      'UPDATE credits SET title_id = ? WHERE title_id = ? AND role = ?',
    ),
    countCredits: db
      .prepare<[number, CreditRole], number>(
        'SELECT COUNT(*) FROM credits WHERE title_id = ? AND role = ?',
      )
      .pluck(),

    links: db.prepare<[number], LinkRow>(`
      SELECT ${LINK_COLUMNS} FROM title_files WHERE title_id = ?
      ORDER BY extra, version, part, file_id`),
    linksFor: db.prepare<[string], LinkRow>(`
      SELECT ${LINK_COLUMNS} FROM title_files
      WHERE title_id IN (SELECT value FROM json_each(?))
      ORDER BY title_id, extra, version, part, file_id`),
    link: db.prepare<[number, number], LinkRow>(
      `SELECT ${LINK_COLUMNS} FROM title_files WHERE title_id = ? AND file_id = ?`,
    ),
    linksOfFile: db.prepare<[number], LinkRow>(
      `SELECT ${LINK_COLUMNS} FROM title_files WHERE file_id = ? ORDER BY title_id`,
    ),
    allLinks: db.prepare<[], LinkRow>(`SELECT ${LINK_COLUMNS} FROM title_files`),
    summaryLinks: db.prepare<[string], SummaryLinkRow>(`
      SELECT tf.title_id AS titleId, tf.file_id AS fileId, tf.extra, tf.part, tf.version,
             f.duration_ms AS durationMs, f.missing_since IS NOT NULL AS missing
      FROM title_files tf JOIN files f ON f.id = tf.file_id
      WHERE tf.title_id IN (SELECT value FROM json_each(?))`),
    insertLink: db.prepare<{
      titleId: number;
      fileId: number;
      extra: number;
      part: number | null;
      version: string;
    }>(`
      INSERT INTO title_files (title_id, file_id, extra, part, version)
      VALUES (@titleId, @fileId, @extra, @part, @version)
      ON CONFLICT (title_id, file_id) DO UPDATE
        SET extra = excluded.extra, part = excluded.part, version = excluded.version`),
    deleteLink: db.prepare<[number, number]>(
      'DELETE FROM title_files WHERE title_id = ? AND file_id = ?',
    ),
    moveLinks: db.prepare<[number, number]>(`
      INSERT OR IGNORE INTO title_files (title_id, file_id, extra, part, version)
      SELECT ?, file_id, extra, part, version FROM title_files WHERE title_id = ?`),
    deleteLinks: db.prepare<[number]>('DELETE FROM title_files WHERE title_id = ?'),

    text: db.prepare<[string], { titleId: number; names: string }>(`
      SELECT title_id AS titleId, names FROM title_text
      WHERE title_id IN (SELECT value FROM json_each(?))`),
    writeText: db.prepare<{
      titleId: number;
      names: string;
      directors: string;
      actors: string;
      characters: string;
    }>(`
      INSERT INTO title_text (title_id, names, directors, actors, characters)
      VALUES (@titleId, @names, @directors, @actors, @characters)
      ON CONFLICT (title_id) DO UPDATE SET
        names = excluded.names, directors = excluded.directors, actors = excluded.actors,
        characters = excluded.characters`),
    deleteText: db.prepare<[number]>('DELETE FROM title_text WHERE title_id = ?'),
  };
}

/**
 * The films of the catalog: their names, credits and files. Every method that writes leaves the
 * search text of the film (`title_text`) up to date; callers wrap several calls in a transaction.
 */
export class TitlesRepository {
  private readonly db: Db;
  private readonly statements: ReturnType<typeof prepareStatements>;

  constructor(db: Db) {
    this.db = db;
    this.statements = prepareStatements(db);
  }

  get(id: number): TitleRecord | undefined {
    const row = this.statements.get.get(id);
    return row === undefined ? undefined : record(row);
  }

  /** Titles matching `ids`, in no guaranteed order. */
  some(ids: readonly number[]): TitleRecord[] {
    if (ids.length === 0) {
      return [];
    }
    return this.statements.some.all(jsonIds(ids)).map(record);
  }

  count(): number {
    return this.statements.count.get() ?? 0;
  }

  /** Makes a title. An episode is then placed in its show (see `ShowsRepository`), and indexed. */
  create(title: NewTitle, now: number, index = true): number {
    const result = this.statements.insert.run({
      kind: title.kind ?? 'film',
      name: title.name,
      nameSource: title.nameSource,
      sortKey: foldText(title.name),
      year: title.year,
      yearSource: title.year === null ? null : title.nameSource,
      now,
    });
    const id = Number(result.lastInsertRowid);
    if (index) {
      this.index(id);
    }
    return id;
  }

  /**
   * Applies what the user typed. An empty name and a year that is none are passed over. A new name
   * or year confirms the film: the user has looked at it.
   */
  update(id: number, patch: TitlePatch, now: number): void {
    this.db.transaction(() => {
      const current = this.get(id);
      if (current === undefined) {
        throw new Error('This film is no longer in the catalog.');
      }
      let confirmed = false;
      const name = patch.name?.trim() ?? '';
      if (name !== '' && name !== current.name) {
        this.statements.setName.run(name, foldText(name), 'user', id);
        confirmed = true;
      }
      if (patch.year !== undefined && patch.year !== current.year && validYear(patch.year)) {
        this.statements.setYear.run(patch.year, patch.year === null ? null : 'user', id);
        confirmed = true;
      }
      if (patch.originalName !== undefined) {
        this.replaceNames(id, 'original', [patch.originalName]);
      }
      if (patch.otherNames !== undefined) {
        this.replaceNames(id, 'other', patch.otherNames);
      }
      if (patch.status !== undefined || confirmed) {
        this.statements.setStatus.run(patch.status ?? 'confirmed', id);
      }
      if (patch.seen !== undefined) {
        this.statements.setSeen.run(patch.seen ? 1 : 0, id);
      }
      if (patch.rating !== undefined && validRating(patch.rating)) {
        this.statements.setRating.run(patch.rating, id);
      }
      if (patch.note !== undefined) {
        this.statements.setNote.run(patch.note.trim(), id);
      }
      this.statements.touch.run(now, id);
      this.index(id);
      // Its episodes are found by the name of their show.
      if (current.kind === 'show' && name !== '' && name !== current.name) {
        for (const episode of this.statements.episodesOf.all(id)) {
          this.index(episode);
        }
      }
    })();
  }

  /** Takes the title out of the catalog, a show with its episodes; its files stay, without one. */
  delete(id: number): void {
    this.db.transaction(() => {
      const affectedPeople = this.statements.showCreditPeople.all(id, id);
      this.statements.deleteEpisodeTexts.run(id);
      this.statements.deleteEpisodes.run(id);
      this.statements.deleteCredits.run(id);
      this.statements.deleteText.run(id);
      this.statements.delete.run(id);
      this.forgetPeopleFor(affectedPeople);
    })();
  }

  names(id: number): { originalName: string; otherNames: string[] } {
    const names = this.statements.names.all(id);
    return {
      originalName: names.find((each) => each.kind === 'original')?.name ?? '',
      otherNames: names.filter((each) => each.kind === 'other').map((each) => each.name),
    };
  }

  /** Every name of every film: how the files of a later scan find the film they are a copy of. */
  knownNames(): KnownName[] {
    return this.statements.knownNames.all();
  }

  credits(id: number): Credit[] {
    return this.statements.credits
      .all(jsonIds([id]))
      .map(({ role, name, character }) => ({ role, name, character }));
  }

  /**
   * Replaces the credits of a film with `credits`, in their order. Names are trimmed, empty ones
   * and repeated ones dropped, and the cast cut to `MAX_CAST`. A credit that was there keeps the
   * source it had; a new one has `source`.
   */
  setCredits(id: number, credits: readonly Credit[], source: Source, now: number): void {
    this.db.transaction(() => {
      const affectedPeople = this.statements.creditPeople.all(id);
      const before = new Map(
        this.statements.credits
          .all(jsonIds([id]))
          .map((credit) => [creditKey(credit), credit.source]),
      );
      this.statements.deleteCredits.run(id);
      const seen = new Set<string>();
      const positions: Record<CreditRole, number> = { director: 0, actor: 0 };
      for (const credit of credits) {
        const name = credit.name.trim().replaceAll(/\s+/g, ' ');
        const character = credit.role === 'actor' ? credit.character.trim() : '';
        const full = credit.role === 'actor' && positions.actor >= MAX_CAST;
        if (foldText(name) === '' || full) {
          continue;
        }
        // One person is credited once in a role, whichever of their spellings is typed.
        const personId = this.personId(name);
        const key = `${credit.role}\n${personId}`;
        if (seen.has(key)) {
          continue;
        }
        seen.add(key);
        this.statements.insertCredit.run({
          titleId: id,
          personId,
          role: credit.role,
          character,
          position: positions[credit.role]++,
          source: before.get(creditKey({ role: credit.role, name, character })) ?? source,
        });
      }
      this.forgetPeopleFor(affectedPeople);
      this.statements.touch.run(now, id);
      this.index(id);
    })();
  }

  /** Names of people that hold `text`, in the name they have or another of their spellings. */
  suggestPeople(text: string): string[] {
    const folded = foldText(text);
    if (folded === '') {
      return [];
    }
    if (Array.from(folded).length >= 3) {
      return this.statements.suggestPeopleFts.all(`"${folded.replaceAll('"', '""')}"`);
    }
    const pattern = `%${likeText(folded)}%`;
    return this.statements.suggestPeopleLike.all(pattern, pattern);
  }

  links(titleId: number): LinkRecord[] {
    return this.statements.links.all(titleId).map(link);
  }

  /** Links for every title in `titleIds` in a single query, grouped by `titleId`. */
  linksFor(titleIds: readonly number[]): Map<number, LinkRecord[]> {
    const grouped = new Map<number, LinkRecord[]>();
    if (titleIds.length === 0) {
      return grouped;
    }
    for (const row of this.statements.linksFor.all(jsonIds(titleIds))) {
      const entry = link(row);
      const list = grouped.get(entry.titleId);
      if (list === undefined) {
        grouped.set(entry.titleId, [entry]);
      } else {
        list.push(entry);
      }
    }
    return grouped;
  }

  linksOfFile(fileId: number): LinkRecord[] {
    return this.statements.linksOfFile.all(fileId).map(link);
  }

  allLinks(): LinkRecord[] {
    return this.statements.allLinks.all().map(link);
  }

  /** Makes `fileId` a file of `titleId`, or changes what it is to it. */
  setLink(entry: LinkRecord): void {
    this.statements.insertLink.run({
      ...entry,
      extra: entry.extra ? 1 : 0,
      part: entry.extra ? null : entry.part,
      version: entry.version.trim(),
    });
  }

  updateLink(titleId: number, fileId: number, patch: TitleFilePatch): void {
    const current = this.statements.link.get(titleId, fileId);
    if (current === undefined) {
      throw new Error('This file is no longer a file of this film.');
    }
    const part = patch.part === undefined ? current.part : patch.part;
    this.setLink({
      titleId,
      fileId,
      extra: patch.extra ?? current.extra !== 0,
      part: part !== null && Number.isInteger(part) && part >= 1 && part <= 99 ? part : null,
      version: patch.version ?? current.version,
    });
  }

  removeLink(titleId: number, fileId: number): void {
    this.statements.deleteLink.run(titleId, fileId);
  }

  /**
   * Says that the film is the one a lookup found, and gives it what the lookup knows. What the
   * user typed stays: a year, an original title, and the directors or the cast as a whole once one
   * of them was typed. What an earlier lookup gave is replaced. With `confirm` the film is
   * confirmed: the user chose the film it is. Without, it stays as it was: a lookup of many films
   * chose for the user.
   */
  applyLookup(id: number, data: LookupData, now: number, confirm = true): void {
    this.db.transaction(() => {
      const current = this.get(id);
      if (current === undefined) {
        throw new Error('This film is no longer in the catalog.');
      }
      this.statements.setLookup.run({
        id,
        tmdbId: data.tmdbId,
        imdbId: data.imdbId,
        runtimeMin: data.runtimeMin,
        lookedUpAt: now,
      });
      this.statements.setPoster.run(data.poster, id);
      this.statements.setLookupMiss.run(null, id);
      const name = data.name?.trim() ?? '';
      if (name !== '') {
        this.statements.setName.run(name, foldText(name), 'tmdb', id);
      }
      if (data.year !== null && current.yearSource !== 'user' && validYear(data.year)) {
        this.statements.setYear.run(data.year, 'tmdb', id);
      }
      const typedOriginal = this.statements.typedOriginal.get(id) !== 0;
      this.statements.deleteLookedUpNames.run(id);
      if (!typedOriginal && data.originalName.trim() !== '') {
        this.statements.insertName.run(id, 'original', data.originalName.trim(), 'tmdb');
      }
      for (const other of data.otherNames) {
        this.statements.insertName.run(id, 'other', other.trim(), 'tmdb');
      }
      this.dropRepeatedNames(id);
      const affectedPeople = this.statements.creditPeople.all(id);
      this.replaceCredits(id, 'director', data.directors);
      this.replaceCredits(id, 'actor', data.cast.slice(0, MAX_CAST));
      if (confirm) {
        this.statements.setStatus.run('confirmed', id);
      }
      this.forgetPeopleFor(affectedPeople);
      this.statements.touch.run(now, id);
      this.index(id);
    })();
  }

  /** The file of the poster of a film in the folder of posters; `null` for none. */
  setPoster(id: number, poster: string | null): void {
    this.statements.setPoster.run(poster, id);
  }

  /** Why a lookup of many films left the film to be looked up by hand; `null` for no reason. */
  setLookupMiss(id: number, miss: LookupMiss | null): void {
    this.statements.setLookupMiss.run(miss, id);
  }

  /**
   * Gives an episode what the lookup of its show found of it, or says that it found nothing of it
   * (`null`). A title from TMDb takes the place of one read from a file name, which the episode is
   * still found by; a title the user typed stays. An empty one gives nothing.
   */
  lookUpEpisode(id: number, found: LookedUpEpisode | null, now: number): void {
    this.db.transaction(() => {
      const current = this.get(id);
      if (current === undefined) {
        return;
      }
      this.statements.setLookup.run({
        id,
        tmdbId: found?.tmdbId ?? null,
        imdbId: null,
        runtimeMin: found?.runtimeMin ?? null,
        lookedUpAt: found === null ? null : now,
      });
      const name = found?.name.trim() ?? '';
      if (name !== '' && name !== current.name && current.nameSource !== 'user') {
        if (current.nameSource !== 'tmdb' && current.name.trim() !== '') {
          this.statements.insertName.run(id, 'other', current.name, current.nameSource);
        }
        this.statements.setName.run(name, foldText(name), 'tmdb', id);
        this.dropRepeatedNames(id);
      }
      this.statements.touch.run(now, id);
      this.index(id);
    })();
  }

  /**
   * Makes one film of two. `intoId` gets the files of `fromId`, its names as other names, and what
   * it lacks itself: a year, directors, a cast, a rating, what a lookup gave. Notes are both kept.
   * `fromId` goes; its poster is the caller's to move or delete.
   */
  merge(fromId: number, intoId: number, now: number): void {
    this.db.transaction(() => {
      const from = this.get(fromId);
      const into = this.get(intoId);
      if (
        from === undefined ||
        into === undefined ||
        fromId === intoId ||
        from.kind !== into.kind
      ) {
        throw new Error('These films cannot be made one.');
      }
      this.statements.moveLinks.run(intoId, fromId);
      this.statements.deleteLinks.run(fromId);

      this.statements.moveNames.run(intoId, fromId);
      this.statements.insertName.run(intoId, 'other', from.name, from.nameSource);
      this.dropRepeatedNames(intoId);

      const affectedPeople = this.statements.creditPeople.all(fromId);
      for (const role of ['director', 'actor'] as const) {
        if (this.statements.countCredits.get(intoId, role) === 0) {
          this.statements.moveCredits.run(intoId, fromId, role);
        } else {
          this.statements.deleteCreditsOf.run(fromId, role);
        }
      }
      if (into.year === null && from.year !== null) {
        this.statements.setYear.run(from.year, from.yearSource, intoId);
      }
      if (into.tmdbId === null && from.tmdbId !== null) {
        this.statements.setLookup.run({ ...from, id: intoId });
      }
      if (from.status === 'confirmed') {
        this.statements.setStatus.run('confirmed', intoId);
      }
      if (from.seen) {
        this.statements.setSeen.run(1, intoId);
      }
      if (into.rating === null && from.rating !== null) {
        this.statements.setRating.run(from.rating, intoId);
      }
      if (from.note !== '' && from.note !== into.note) {
        this.statements.setNote.run([into.note, from.note].filter(Boolean).join('\n'), intoId);
      }
      this.statements.deleteText.run(fromId);
      this.statements.delete.run(fromId);
      this.forgetPeopleFor(affectedPeople);
      this.statements.touch.run(now, intoId);
      this.index(intoId);
    })();
  }

  /**
   * Rows of the list of films. `words` are the folded words the list was searched with: a film
   * found by none of its names says which of its cast it was found by.
   */
  summaries(ids: readonly number[], words: readonly string[]): TitleSummary[] {
    const json = jsonIds(ids);
    const links = Map.groupBy(this.statements.summaryLinks.all(json), (row) => row.titleId);
    const credits = Map.groupBy(this.statements.credits.all(json), (row) => row.titleId);
    const names = new Map(this.statements.text.all(json).map((row) => [row.titleId, row.names]));
    return this.statements.some.all(json).map((row): TitleSummary => {
      const title = record(row);
      const mine = credits.get(title.id) ?? [];
      return {
        id: title.id,
        name: title.name,
        year: title.year,
        status: title.status,
        seen: title.seen,
        rating: title.rating,
        directors: mine
          .filter((credit) => credit.role === 'director')
          .map((credit) => credit.name)
          .join(', '),
        ...copiesOf(links.get(title.id) ?? [], title.runtimeMin),
        addedAt: title.createdAt,
        match: matchOf(words, names.get(title.id) ?? '', mine),
        poster: title.poster,
        lookedUpAt: title.lookedUpAt,
      };
    });
  }

  private replaceNames(id: number, kind: 'original' | 'other', names: readonly string[]): void {
    this.statements.deleteNames.run(id, kind);
    for (const name of names) {
      const trimmed = name.trim();
      if (trimmed !== '') {
        this.statements.insertName.run(id, kind, trimmed, 'user');
      }
    }
    this.dropRepeatedNames(id);
  }

  /** A film needs each of its names once: not twice, and not its own name among the others. */
  private dropRepeatedNames(id: number): void {
    this.statements.dropRepeatedNames.run({ id });
  }

  /** Deletes any person in `personIds` who no longer has any credits. */
  private forgetPeopleFor(personIds: readonly number[]): void {
    if (personIds.length > 0) {
      this.statements.forgetSpecificPeople.run(jsonIds(personIds));
    }
  }

  /** The person a typed credit names: by their name, or another of their spellings; else a new one. */
  private personId(name: string): number {
    const key = foldText(name);
    const known = this.statements.person.get(key, key);
    return known ?? Number(this.statements.insertPerson.run(name, key, null).lastInsertRowid);
  }

  /**
   * The person a lookup credits: the one with that id on TMDb (or made one with it), else one of
   * that name, or with it among their other spellings, that no lookup has identified yet, who is
   * from now on this one, else a new one. A person found by another spelling keeps their name.
   */
  private lookedUpPersonId(person: LookedUpPerson): number {
    const key = foldText(person.name);
    const identified = this.statements.personOnTmdb.get(person.tmdbId, person.tmdbId);
    if (identified !== undefined) {
      return identified;
    }
    const sameName = this.statements.personOffTmdb.get(key, key);
    if (sameName !== undefined) {
      if (sameName.byOtherName === 0) {
        this.statements.identifyPerson.run(person.tmdbId, person.name, sameName.id);
      } else {
        this.statements.identifyPersonOnly.run(person.tmdbId, sameName.id);
      }
      return sameName.id;
    }
    return Number(
      this.statements.insertPerson.run(person.name, key, person.tmdbId).lastInsertRowid,
    );
  }

  /** Gives a film the credits of a lookup for `role`, unless the user typed some: those stay. */
  private replaceCredits(id: number, role: CreditRole, people: readonly LookedUpPerson[]): void {
    if (people.length === 0 || this.statements.countCreditsFrom.get(id, role, 'user') !== 0) {
      return;
    }
    this.statements.deleteCreditsOf.run(id, role);
    // Two people of TMDb that the user made one are credited once, where the first of them is.
    const credited = new Set<number>();
    people.forEach((person, position) => {
      const personId = this.lookedUpPersonId(person);
      if (credited.has(personId)) {
        return;
      }
      credited.add(personId);
      this.statements.insertCredit.run({
        titleId: id,
        personId,
        role,
        character: role === 'actor' ? (person.character ?? '').trim() : '',
        position,
        source: 'tmdb',
      });
    });
  }

  /** Writes again what the title is searched by; an episode is found by the name of its show too. */
  index(id: number): void {
    const title = this.get(id);
    if (title === undefined) {
      return;
    }
    const { originalName, otherNames } = this.names(id);
    const show = title.kind === 'episode' ? this.statements.showOf.get(id) : undefined;
    if (show !== undefined) {
      otherNames.push(show);
    }
    const credits = this.statements.credits.all(jsonIds([id]));
    const spellings = this.statements.otherNamesOfCredits.all(id);
    const lines = (values: readonly string[]): string =>
      values
        .map(foldText)
        .filter((value) => value !== '')
        .join('\n');
    const of = (role: CreditRole): CreditRow[] => credits.filter((credit) => credit.role === role);
    // A person is found by their other spellings too.
    const namesOf = (role: CreditRole): string[] => [
      ...of(role).map((credit) => credit.name),
      ...spellings.filter((spelling) => spelling.role === role).map((spelling) => spelling.name),
    ];
    this.statements.writeText.run({
      titleId: id,
      names: lines([title.name, originalName, ...otherNames]),
      directors: lines(namesOf('director')),
      actors: lines(namesOf('actor')),
      characters: lines(of('actor').map((credit) => credit.character)),
    });
  }
}

function record(row: TitleRow): TitleRecord {
  return { ...row, seen: row.seen !== 0 };
}

function link(row: LinkRow): LinkRecord {
  return { ...row, extra: row.extra !== 0 };
}

function creditKey(credit: Credit): string {
  return `${credit.role}\n${foldText(credit.name)}\n${credit.character}`;
}

function validYear(year: number | null): boolean {
  return year === null || (Number.isInteger(year) && year >= FIRST_YEAR && year <= LAST_YEAR);
}

function validRating(rating: number | null): boolean {
  return rating === null || (Number.isInteger(rating) && rating >= 1 && rating <= 5);
}

/** `text` as LIKE takes it literally, with `\` as the escape character. */
export function likeText(text: string): string {
  return text.replaceAll(/[\\%_]/g, '\\$&');
}

/**
 * How many copies and extras a film has, how long it runs and whether it can be played. It runs as
 * long as its longest copy; as long as a lookup said (`runtimeMin`) while no copy was measured.
 */
function copiesOf(
  links: readonly SummaryLinkRow[],
  runtimeMin: number | null,
): Pick<TitleSummary, 'durationMs' | 'copies' | 'extras' | 'availability'> {
  const main = links.filter((row) => row.extra === 0);
  const whole = main.filter((row) => row.part === null);
  // The parts of a copy are told from those of another copy by their version.
  const split = Map.groupBy(
    main.filter((row) => row.part !== null),
    (row) => row.version,
  );
  const durations = [
    ...whole.map((row) => row.durationMs),
    ...Array.from(split.values(), (parts) =>
      parts.some((row) => row.durationMs === null)
        ? null
        : parts.reduce((sum, row) => sum + (row.durationMs ?? 0), 0),
    ),
  ].filter((duration) => duration !== null);
  let availability: Availability = 'none';
  if (main.length > 0) {
    availability = main.some((row) => row.missing === 0) ? 'present' : 'missing';
  }
  const lookedUp = runtimeMin === null ? null : runtimeMin * 60_000;
  return {
    durationMs: durations.length === 0 ? lookedUp : Math.max(...durations),
    copies: whole.length + split.size,
    extras: links.length - main.length,
    availability,
  };
}

/** `Claire Bennett as Clara Moss`: the first of the cast that a word the names lack is found in. */
function matchOf(
  words: readonly string[],
  names: string,
  credits: readonly CreditRow[],
): string | null {
  const elsewhere = words.filter((word) => !names.includes(word));
  if (elsewhere.length === 0) {
    return null;
  }
  const found = credits.find(
    (credit) =>
      credit.role === 'actor' &&
      elsewhere.some(
        (word) => foldText(credit.name).includes(word) || foldText(credit.character).includes(word),
      ),
  );
  if (found === undefined) {
    return null;
  }
  return found.character === '' ? found.name : `${found.name} as ${found.character}`;
}
