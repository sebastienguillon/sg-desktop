import type {
  CreditRole,
  PersonCredit,
  PersonDetail,
  PersonPatch,
  PersonSummary,
  SearchResult,
} from '@shared/model';
import type { Db } from '../database/database';
import { jsonIds } from '../database/database';
import { foldText } from '../text/fold';
import type { TitlesRepository } from '../titles/titles-repository';
import { likeText } from '../titles/titles-repository';

/** The trigram index finds text of three characters or more; shorter text uses LIKE. */
const TRIGRAM = 3;

/** What `is:` finds of a person. */
const FILTERS: Readonly<Record<string, string>> = {
  director: `EXISTS (SELECT 1 FROM credits c WHERE c.person_id = p.id AND c.role = 'director')`,
  actor: `EXISTS (SELECT 1 FROM credits c WHERE c.person_id = p.id AND c.role = 'actor')`,
  lookedup: 'p.tmdb_id IS NOT NULL',
};

/** A word of a search for people (see `PeopleRepository.search`). */
type PeopleTerm =
  | { readonly kind: 'text'; readonly folded: string; readonly negated: boolean }
  | { readonly kind: 'is'; readonly filter: string; readonly negated: boolean };

interface PersonRow {
  readonly id: number;
  readonly name: string;
  readonly nameKey: string;
  readonly tmdbId: number | null;
}

interface SummaryRow {
  readonly id: number;
  readonly name: string;
  readonly otherNames: string;
  readonly directed: number;
  readonly played: number;
  readonly shows: number;
  readonly lookedUp: number;
}

interface CreditRow {
  readonly id: number;
  readonly titleId: number;
  readonly role: CreditRole;
  readonly character: string;
}

/** Counted among the titles of a person: films, and shows (not their episodes). */
const COUNT = (role: CreditRole | null, kind: 'film' | 'show'): string => `
  (SELECT COUNT(DISTINCT c.title_id) FROM credits c JOIN titles t ON t.id = c.title_id
   WHERE c.person_id = p.id AND t.kind = '${kind}'${role === null ? '' : ` AND c.role = '${role}'`})`;

function prepareStatements(db: Db) {
  return {
    get: db.prepare<[number], PersonRow>(
      'SELECT id, name, name_key AS nameKey, tmdb_id AS tmdbId FROM people WHERE id = ?',
    ),
    summaries: db.prepare<[string], SummaryRow>(`
      SELECT p.id, p.name, p.tmdb_id IS NOT NULL AS lookedUp,
        ${COUNT('director', 'film')} AS directed,
        ${COUNT('actor', 'film')} AS played,
        ${COUNT(null, 'show')} AS shows,
        (SELECT json_group_array(name) FROM (
           SELECT name FROM person_names WHERE person_id = p.id ORDER BY name_key)) AS otherNames
      FROM people p WHERE p.id IN (SELECT value FROM json_each(?))`),
    credits: db.prepare<[number], PersonCredit>(`
      SELECT t.id AS titleId, t.kind, t.name, t.year, c.role, c.character
      FROM credits c JOIN titles t ON t.id = c.title_id
      WHERE c.person_id = ? AND t.kind IN ('film', 'show')
      ORDER BY t.year IS NULL, t.year, t.sort_key, t.id, c.role = 'actor'`),
    creditsOf: db.prepare<[number], CreditRow>(
      'SELECT id, title_id AS titleId, role, character FROM credits WHERE person_id = ?',
    ),
    titlesOf: db
      .prepare<[number], number>('SELECT DISTINCT title_id FROM credits WHERE person_id = ?')
      .pluck(),
    otherNames: db.prepare<[number], { name: string; nameKey: string }>(
      'SELECT name, name_key AS nameKey FROM person_names WHERE person_id = ? ORDER BY name_key',
    ),
    setName: db.prepare<[string, string, number]>(
      'UPDATE people SET name = ?, name_key = ? WHERE id = ?',
    ),
    deleteOtherNames: db.prepare<[number]>('DELETE FROM person_names WHERE person_id = ?'),
    deleteOtherName: db.prepare<[number, string]>(
      'DELETE FROM person_names WHERE person_id = ? AND name_key = ?',
    ),
    insertOtherName: db.prepare<[number, string, string]>(
      'INSERT OR IGNORE INTO person_names (person_id, name, name_key) VALUES (?, ?, ?)',
    ),
    moveCredit: db.prepare<[number, number]>('UPDATE credits SET person_id = ? WHERE id = ?'),
    setCharacter: db.prepare<[string, number]>('UPDATE credits SET character = ? WHERE id = ?'),
    deleteCredit: db.prepare<[number]>('DELETE FROM credits WHERE id = ?'),
    setTmdbId: db.prepare<[number, number]>('UPDATE people SET tmdb_id = ? WHERE id = ?'),
    remember: db.prepare<[number, number]>(
      'INSERT OR REPLACE INTO people_merged (tmdb_id, person_id) VALUES (?, ?)',
    ),
    handOverMerged: db.prepare<[number, number]>(
      'UPDATE people_merged SET person_id = ? WHERE person_id = ?',
    ),
    delete: db.prepare<[number]>('DELETE FROM people WHERE id = ?'),
  };
}

/**
 * The people the films and shows of the catalog credit: who directed or created them, who is in
 * them. A person has one name, which credits show, and other spellings, which find them too: in a
 * search of people, of films and shows, and when a credit is typed or looked up. Every method that
 * writes leaves the search text of the titles they are credited in up to date.
 */
export class PeopleRepository {
  private readonly db: Db;
  private readonly titles: TitlesRepository;
  private readonly statements: ReturnType<typeof prepareStatements>;

  constructor(db: Db, titles: TitlesRepository) {
    this.db = db;
    this.titles = titles;
    this.statements = prepareStatements(db);
  }

  /**
   * Ids of the people that match `query`, by name. Its words are found in their name or in one of
   * their other spellings, whatever the case and accents; `"quoted words"` in that order; `-word`
   * excludes; `is:director` (directed a film, or created a show), `is:actor`, `is:lookedup`.
   */
  search(query: string): SearchResult {
    const started = performance.now();
    const parameters: string[] = [];
    const conditions = parsePeopleQuery(query).map((term) => {
      const not = term.negated ? 'NOT ' : '';
      if (term.kind === 'is') {
        return `${not}${FILTERS[term.filter] ?? '1'}`;
      }
      if (Array.from(term.folded).length >= TRIGRAM) {
        parameters.push(`"${term.folded.replaceAll('"', '""')}"`);
        return `${not}p.id IN (SELECT rowid FROM people_fts WHERE people_fts MATCH ?)`;
      }
      const pattern = `%${likeText(term.folded)}%`;
      parameters.push(pattern, pattern);
      return `${not}(p.name_key LIKE ? ESCAPE '\\' OR EXISTS (
        SELECT 1 FROM person_names n WHERE n.person_id = p.id AND n.name_key LIKE ? ESCAPE '\\'))`;
    });
    const where = conditions.length === 0 ? '' : `WHERE ${conditions.join(' AND ')}`;
    const ids = this.db
      .prepare<string[], number>(`SELECT p.id FROM people p ${where} ORDER BY p.name_key, p.id`)
      .pluck()
      .all(...parameters);
    return { ids: Int32Array.from(ids), elapsedMs: performance.now() - started };
  }

  summaries(ids: readonly number[]): PersonSummary[] {
    return this.statements.summaries.all(jsonIds(ids)).map(summary);
  }

  /** A person with what they are credited in; `null` once they are no longer in the catalog. */
  detail(id: number): PersonDetail | null {
    const row = this.statements.summaries.get(jsonIds([id]));
    if (row === undefined) {
      return null;
    }
    return { ...summary(row), credits: this.statements.credits.all(id) };
  }

  /**
   * Renames a person, or replaces their other spellings. An empty name is passed over; a name that
   * was one of their other spellings takes its place, and the name they had becomes one. Resolves
   * with the titles they are credited in, which changed.
   */
  update(id: number, patch: PersonPatch): number[] {
    return this.db.transaction(() => {
      const person = this.require(id);
      let nameKey = person.nameKey;
      const name = clean(patch.name ?? '');
      if (name !== '' && name !== person.name) {
        nameKey = foldText(name);
        if (nameKey !== person.nameKey && this.hasOtherName(id, nameKey)) {
          this.statements.deleteOtherName.run(id, nameKey);
          this.statements.insertOtherName.run(id, person.name, person.nameKey);
        }
        this.statements.setName.run(name, nameKey, id);
      }
      if (patch.otherNames !== undefined) {
        this.statements.deleteOtherNames.run(id);
        for (const typed of patch.otherNames) {
          const other = clean(typed);
          const key = foldText(other);
          if (key !== '' && key !== nameKey) {
            this.statements.insertOtherName.run(id, other, key);
          }
        }
      }
      return this.reindex(id);
    })();
  }

  /**
   * Makes `fromId` and `intoId` one person: `intoId` keeps its name, and is given the credits of
   * `fromId`, whose name and other spellings become other spellings of it. Where both are credited
   * in one role of one title, one credit stays. Who TMDb knows `fromId` as is remembered, so that a
   * later lookup credits `intoId`. Resolves with the titles they are credited in, which changed.
   */
  merge(fromId: number, intoId: number): number[] {
    if (fromId === intoId) {
      throw new Error('A person cannot be made one with themselves.');
    }
    return this.db.transaction(() => {
      const from = this.require(fromId);
      const into = this.require(intoId);
      const theirs = new Map(
        this.statements.creditsOf
          .all(intoId)
          .map((credit) => [`${credit.titleId}\n${credit.role}`, credit]),
      );
      for (const credit of this.statements.creditsOf.all(fromId)) {
        const same = theirs.get(`${credit.titleId}\n${credit.role}`);
        if (same === undefined) {
          this.statements.moveCredit.run(intoId, credit.id);
          continue;
        }
        if (same.character === '' && credit.character !== '') {
          this.statements.setCharacter.run(credit.character, same.id);
        }
        this.statements.deleteCredit.run(credit.id);
      }
      const spellings = [
        { name: from.name, nameKey: from.nameKey },
        ...this.statements.otherNames.all(fromId),
      ];
      for (const spelling of spellings) {
        if (spelling.nameKey !== into.nameKey) {
          this.statements.insertOtherName.run(intoId, spelling.name, spelling.nameKey);
        }
      }
      if (from.tmdbId !== null && into.tmdbId === null) {
        this.statements.setTmdbId.run(from.tmdbId, intoId);
      } else if (from.tmdbId !== null && from.tmdbId !== into.tmdbId) {
        this.statements.remember.run(from.tmdbId, intoId);
      }
      this.statements.handOverMerged.run(intoId, fromId);
      this.statements.delete.run(fromId);
      return this.reindex(intoId);
    })();
  }

  private require(id: number): PersonRow {
    const person = this.statements.get.get(id);
    if (person === undefined) {
      throw new Error('This person is no longer in the catalog.');
    }
    return person;
  }

  private hasOtherName(id: number, nameKey: string): boolean {
    return this.statements.otherNames.all(id).some((other) => other.nameKey === nameKey);
  }

  /** Writes again the search text of the titles a person is credited in; resolves with them. */
  private reindex(id: number): number[] {
    const titles = this.statements.titlesOf.all(id);
    for (const title of titles) {
      this.titles.index(title);
    }
    return titles;
  }
}

/** The words of a search for people: `-` excludes, quotes keep words together, `is:` filters. */
export function parsePeopleQuery(query: string): PeopleTerm[] {
  const terms: PeopleTerm[] = [];
  for (const match of query.matchAll(/(-?)(?:"([^"]*)"?|(\S+))/g)) {
    const negated = match[1] === '-';
    const quoted = match[2];
    const word = match[3] ?? '';
    const filter = quoted === undefined ? /^is:(\w+)$/i.exec(word)?.[1]?.toLowerCase() : undefined;
    if (filter !== undefined && Object.hasOwn(FILTERS, filter)) {
      terms.push({ kind: 'is', filter, negated });
      continue;
    }
    const folded = foldText(quoted ?? word);
    if (folded !== '') {
      terms.push({ kind: 'text', folded, negated });
    }
  }
  return terms;
}

/** A name as it is kept: trimmed, with single spaces. */
function clean(name: string): string {
  return name.trim().replaceAll(/\s+/g, ' ');
}

function summary(row: SummaryRow): PersonSummary {
  return {
    id: row.id,
    name: row.name,
    otherNames: JSON.parse(row.otherNames) as string[],
    directed: row.directed,
    played: row.played,
    shows: row.shows,
    lookedUp: row.lookedUp !== 0,
  };
}
