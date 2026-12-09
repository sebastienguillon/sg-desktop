import type { Db } from '../database/database';
import type { NamedFile, ProposedFilm } from '../naming/propose';
import { proposeFilms } from '../naming/propose';
import { nameKey } from '../text/fold';
import type { KnownName, TitlesRepository } from './titles-repository';

function prepareStatements(db: Db) {
  return {
    hasPending: db
      .prepare<[], number>(
        `SELECT EXISTS (
           SELECT 1 FROM files f JOIN roots r ON r.id = f.root_id
           WHERE r.kind = 'films' AND f.proposed_at IS NULL
         )`,
      )
      .pluck(),
    files: db.prepare<[], NamedFile & { readonly pending: number }>(`
      SELECT f.id, f.root_id AS rootId, f.dir, f.name, f.ext, f.size, f.signature,
        f.proposed_at IS NULL AS pending
      FROM files f JOIN roots r ON r.id = f.root_id
      WHERE r.kind = 'films'`),
    markRead: db.prepare<[number]>(`
      UPDATE files SET proposed_at = ?
      WHERE proposed_at IS NULL AND root_id IN (SELECT id FROM roots WHERE kind = 'films')`),
  };
}

/**
 * Proposes a film for each file of a film folder whose name was not read yet (`proposeFilms` says
 * how names are read). A file goes to the film its copies are already in, else to the film of
 * that name and year, else to a new film, marked as proposed. Nothing the user entered is changed:
 * films are only ever added, and files given to them. The files of series folders are left alone:
 * they are episodes.
 *
 * It reads the catalog alone, never a folder: it may run at any time.
 */
export class Proposer {
  private readonly db: Db;
  private readonly titles: TitlesRepository;
  private readonly statements: ReturnType<typeof prepareStatements>;

  constructor(db: Db, titles: TitlesRepository) {
    this.db = db;
    this.titles = titles;
    this.statements = prepareStatements(db);
  }

  /** Resolves with the ids of the films that were made or given files. */
  run(now: number): number[] {
    if (this.statements.hasPending.get() !== 1) {
      return [];
    }
    const files = this.statements.files.all();
    const pending = new Set(files.filter((file) => file.pending !== 0).map((file) => file.id));
    if (pending.size === 0) {
      return [];
    }
    const proposals = proposeFilms(files, new Date(now).getFullYear() + 1);
    const changed = new Set<number>();
    this.db.transaction(() => {
      const filmsOfFile = new Map<number, number[]>();
      for (const { fileId, titleId } of this.titles.allLinks()) {
        const list = filmsOfFile.get(fileId);
        if (list === undefined) {
          filmsOfFile.set(fileId, [titleId]);
        } else {
          list.push(titleId);
        }
      }
      const byName = Map.groupBy(this.titles.knownNames(), (known) => nameKey(known.name));
      for (const proposal of proposals) {
        const mine = proposal.files.filter(
          (file) => pending.has(file.id) && !filmsOfFile.has(file.id),
        );
        if (mine.length === 0) {
          continue;
        }
        const titleId =
          filmOfCopies(proposal, filmsOfFile) ??
          filmOfName(proposal, byName.get(nameKey(proposal.name)) ?? []) ??
          this.create(proposal, now);
        for (const file of mine) {
          this.titles.setLink({
            titleId,
            fileId: file.id,
            extra: file.extra,
            part: file.part,
            version: file.version,
          });
        }
        changed.add(titleId);
      }
      this.statements.markRead.run(now);
    })();
    return Array.from(changed);
  }

  private create(proposal: ProposedFilm, now: number): number {
    const id = this.titles.create(
      { name: proposal.name, nameSource: proposal.source, year: proposal.year },
      now,
    );
    if (proposal.director !== null) {
      this.titles.setCredits(
        id,
        [{ role: 'director', name: proposal.director, character: '' }],
        'file',
        now,
      );
    }
    return id;
  }
}

/** The film most of the other files of the proposal are already in. */
function filmOfCopies(
  proposal: ProposedFilm,
  filmsOfFile: ReadonlyMap<number, readonly number[]>,
): number | null {
  const counts = new Map<number, number>();
  for (const file of proposal.files) {
    for (const titleId of filmsOfFile.get(file.id) ?? []) {
      counts.set(titleId, (counts.get(titleId) ?? 0) + 1);
    }
  }
  let best: number | null = null;
  for (const [titleId, count] of counts) {
    if (best === null || count > (counts.get(best) ?? 0)) {
      best = titleId;
    }
  }
  return best;
}

/**
 * The film that goes by the name of the proposal: of the same year, or the only one of that name
 * when one of the two has no year.
 */
function filmOfName(proposal: ProposedFilm, known: readonly KnownName[]): number | null {
  const sameYear = known.find((film) => film.year === proposal.year);
  if (sameYear !== undefined) {
    return sameYear.titleId;
  }
  const films = new Set(
    known
      .filter((film) => film.year === null || proposal.year === null)
      .map((film) => film.titleId),
  );
  const [only] = films;
  return films.size === 1 && only !== undefined ? only : null;
}
