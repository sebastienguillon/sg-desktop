import type { Db } from '../database/database';
import type { NamedFile, ProposedFile } from '../naming/propose';
import type { ProposedEpisode, ProposedShow } from '../naming/propose-episodes';
import { proposeEpisodes } from '../naming/propose-episodes';
import { nameKey } from '../text/fold';
import type { TitlesRepository } from '../titles/titles-repository';
import type { EpisodePlace, KnownShow, ShowsRepository } from './shows-repository';

function prepareStatements(db: Db) {
  return {
    hasPending: db
      .prepare<[], number>(
        `SELECT EXISTS (
           SELECT 1 FROM files f JOIN roots r ON r.id = f.root_id
           WHERE r.kind = 'series' AND f.proposed_at IS NULL
         )`,
      )
      .pluck(),
    files: db.prepare<[], NamedFile & { readonly pending: number }>(`
      SELECT f.id, f.root_id AS rootId, f.dir, f.name, f.ext, f.size, f.signature,
        f.proposed_at IS NULL AS pending
      FROM files f JOIN roots r ON r.id = f.root_id
      WHERE r.kind = 'series'`),
    markRead: db.prepare<[number]>(`
      UPDATE files SET proposed_at = ?
      WHERE proposed_at IS NULL AND root_id IN (SELECT id FROM roots WHERE kind = 'series')`),
  };
}

/** O(1) lookup index of episodes belonging to one show. */
class ShowEpisodeIndex {
  private readonly byNumber = new Map<string, number>();
  private readonly byAired = new Map<string, number>();
  private readonly byUnnamed = new Map<string, number>();

  add(place: EpisodePlace, name: string): void {
    if (place.number !== null) {
      const key = `${place.season ?? ''}:${place.number}`;
      if (!this.byNumber.has(key)) {
        this.byNumber.set(key, place.titleId);
      }
    }
    if (place.aired !== null && !this.byAired.has(place.aired)) {
      this.byAired.set(place.aired, place.titleId);
    }
    if (place.number === null && place.aired === null) {
      const key = `${place.season ?? ''}:${nameKey(name)}`;
      if (!this.byUnnamed.has(key)) {
        this.byUnnamed.set(key, place.titleId);
      }
    }
  }

  find(episode: ProposedEpisode): number | null {
    if (episode.number !== null) {
      return this.byNumber.get(`${episode.season ?? ''}:${episode.number}`) ?? null;
    }
    if (episode.aired !== null) {
      return this.byAired.get(episode.aired) ?? null;
    }
    return this.byUnnamed.get(`${episode.season ?? ''}:${nameKey(episode.name)}`) ?? null;
  }
}

/** What the catalog holds before a run: what the files of the run are placed by. */
interface Known {
  /** The titles each file is a file of. */
  readonly titlesOfFile: ReadonlyMap<number, readonly number[]>;
  /** Where each episode is. */
  readonly places: ReadonlyMap<number, EpisodePlace>;
  /** Episodes indexed per show for O(1) placement lookup. */
  readonly byShow: Map<number, ShowEpisodeIndex>;
  /** The shows by the key of their name. */
  readonly showsByName: ReadonlyMap<string, readonly KnownShow[]>;
}

/**
 * Proposes shows and episodes for the files of the series folders whose names were not read yet
 * (`proposeEpisodes` says how names are read). A file goes to the episode its copies are already
 * in, else to the episode of its show with its number (or day, or name), else to a new episode,
 * marked as proposed; a show is found the same way, by the episodes of its files or by its name and
 * year. Nothing the user entered is changed: shows and episodes are only ever added, and files given
 * to them.
 *
 * It reads the catalog alone, never a folder: it may run at any time.
 */
export class SeriesProposer {
  private readonly db: Db;
  private readonly titles: TitlesRepository;
  private readonly shows: ShowsRepository;
  private readonly statements: ReturnType<typeof prepareStatements>;

  constructor(db: Db, titles: TitlesRepository, shows: ShowsRepository) {
    this.db = db;
    this.titles = titles;
    this.shows = shows;
    this.statements = prepareStatements(db);
  }

  /** Resolves with the ids of the shows that were made or given files. */
  run(now: number): number[] {
    if (this.statements.hasPending.get() !== 1) {
      return [];
    }
    const files = this.statements.files.all();
    const pending = new Set(files.filter((file) => file.pending !== 0).map((file) => file.id));
    if (pending.size === 0) {
      return [];
    }
    const proposals = proposeEpisodes(files, new Date(now).getFullYear() + 1);
    const changed = new Set<number>();
    this.db.transaction(() => {
      const titlesOfFile = new Map<number, number[]>();
      for (const { fileId, titleId } of this.titles.allLinks()) {
        const list = titlesOfFile.get(fileId);
        if (list === undefined) {
          titlesOfFile.set(fileId, [titleId]);
        } else {
          list.push(titleId);
        }
      }
      const places = new Map<number, EpisodePlace>();
      const byShow = new Map<number, ShowEpisodeIndex>();
      for (const row of this.shows.placesWithNames()) {
        places.set(row.titleId, row);
        let index = byShow.get(row.showId);
        if (index === undefined) {
          index = new ShowEpisodeIndex();
          byShow.set(row.showId, index);
        }
        index.add(row, row.name);
      }
      const known: Known = {
        titlesOfFile,
        places,
        byShow,
        showsByName: Map.groupBy(this.shows.shows(), (show) => nameKey(show.name)),
      };
      const isMine = (file: ProposedFile | number): boolean => {
        const id = typeof file === 'number' ? file : file.id;
        return pending.has(id) && !titlesOfFile.has(id);
      };
      for (const proposal of proposals) {
        const episodes = proposal.episodes.filter((episode) => episode.files.some(isMine));
        const extras = proposal.extras.filter(isMine);
        if (episodes.length === 0 && extras.length === 0) {
          continue;
        }
        const showId =
          showOfFiles(proposal, known) ??
          showOfName(proposal, known.showsByName.get(nameKey(proposal.name)) ?? []) ??
          this.shows.createShow(proposal.name, proposal.source, proposal.year, now);
        let showIndex = known.byShow.get(showId);
        if (showIndex === undefined) {
          showIndex = new ShowEpisodeIndex();
          known.byShow.set(showId, showIndex);
        }
        for (const episode of episodes) {
          const episodeId =
            episodeOfCopies(episode, known) ??
            showIndex.find(episode) ??
            this.createEpisode(showId, episode, proposal, now, showIndex);
          for (const file of episode.files.filter(isMine)) {
            this.titles.setLink({
              titleId: episodeId,
              fileId: file.id,
              extra: file.extra,
              part: file.part,
              version: file.version,
            });
          }
        }
        for (const fileId of extras) {
          this.titles.setLink({ titleId: showId, fileId, extra: true, part: null, version: '' });
        }
        changed.add(showId);
      }
      this.statements.markRead.run(now);
    })();
    return Array.from(changed);
  }

  private createEpisode(
    showId: number,
    episode: ProposedEpisode,
    show: ProposedShow,
    now: number,
    showIndex: ShowEpisodeIndex,
  ): number {
    const id = this.shows.createEpisode(
      showId,
      {
        season: episode.season,
        number: episode.number,
        aired: episode.aired,
        name: episode.name,
        nameSource: show.source,
      },
      now,
    );
    showIndex.add(
      {
        titleId: id,
        showId,
        season: episode.season,
        number: episode.number,
        aired: episode.aired,
      },
      episode.name,
    );
    return id;
  }
}

/** The show most of the other files of the proposal are already in, through their episodes. */
function showOfFiles(proposal: ProposedShow, known: Known): number | null {
  const fileIds = [
    ...proposal.episodes.flatMap((episode) => episode.files.map((file) => file.id)),
    ...proposal.extras,
  ];
  return mostCommon(
    fileIds.flatMap((fileId) =>
      (known.titlesOfFile.get(fileId) ?? []).map(
        (titleId) => known.places.get(titleId)?.showId ?? titleId,
      ),
    ),
  );
}

/**
 * The show that goes by the name of the proposal: of the same year, or the only one of that name
 * when one of the two has no year.
 */
function showOfName(proposal: ProposedShow, known: readonly KnownShow[]): number | null {
  const sameYear = known.find((show) => show.year === proposal.year);
  if (sameYear !== undefined) {
    return sameYear.id;
  }
  const shows = known.filter((show) => show.year === null || proposal.year === null);
  const [only] = shows;
  return shows.length === 1 && only !== undefined ? only.id : null;
}

/** The episode most of the other files of the proposed episode are already in. */
function episodeOfCopies(episode: ProposedEpisode, known: Known): number | null {
  return mostCommon(
    episode.files.flatMap((file) =>
      (known.titlesOfFile.get(file.id) ?? []).filter((titleId) => known.places.has(titleId)),
    ),
  );
}

function mostCommon(ids: readonly number[]): number | null {
  const counts = new Map<number, number>();
  for (const id of ids) {
    counts.set(id, (counts.get(id) ?? 0) + 1);
  }
  let best: number | null = null;
  for (const [id, count] of counts) {
    if (best === null || count > (counts.get(best) ?? 0)) {
      best = id;
    }
  }
  return best;
}
