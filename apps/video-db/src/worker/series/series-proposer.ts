import type { Db } from '../database/database';
import type { NamedFile, ProposedFile } from '../naming/propose';
import type { ProposedEpisode, ProposedShow } from '../naming/propose-episodes';
import { proposeEpisodes } from '../naming/propose-episodes';
import { nameKey } from '../text/fold';
import type { TitlesRepository } from '../titles/titles-repository';
import type { EpisodePlace, KnownShow, ShowsRepository } from './shows-repository';

function prepareStatements(db: Db) {
  return {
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

/** What the catalogue holds before a run: what the files of the run are placed by. */
interface Known {
  /** The titles each file is a file of. */
  readonly titlesOfFile: ReadonlyMap<number, readonly number[]>;
  /** Where each episode is. */
  readonly places: ReadonlyMap<number, EpisodePlace>;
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
 * It reads the catalogue alone, never a folder: it may run at any time.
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
        titlesOfFile.set(fileId, [...(titlesOfFile.get(fileId) ?? []), titleId]);
      }
      const known: Known = {
        titlesOfFile,
        places: new Map(this.shows.places().map((place) => [place.titleId, place])),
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
        // Episodes made by this run, found as those of the catalogue are.
        const made: EpisodePlace[] = [];
        for (const episode of episodes) {
          const episodeId =
            episodeOfCopies(episode, known) ??
            episodeOfPlace(episode, showId, [...known.places.values(), ...made], this.titles) ??
            this.createEpisode(showId, episode, proposal, now, made);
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
    made: EpisodePlace[],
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
    made.push({
      titleId: id,
      showId,
      season: episode.season,
      number: episode.number,
      aired: episode.aired,
    });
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

/**
 * The episode of show `showId` at the place of the proposed one: the same season and number, or
 * day; for one placed by neither, the same season and name.
 */
function episodeOfPlace(
  episode: ProposedEpisode,
  showId: number,
  places: readonly EpisodePlace[],
  titles: TitlesRepository,
): number | null {
  const mine = places.filter((place) => place.showId === showId);
  if (episode.number !== null) {
    return (
      mine.find((place) => place.season === episode.season && place.number === episode.number)
        ?.titleId ?? null
    );
  }
  if (episode.aired !== null) {
    return mine.find((place) => place.aired === episode.aired)?.titleId ?? null;
  }
  const key = nameKey(episode.name);
  return (
    mine.find(
      (place) =>
        place.number === null &&
        place.aired === null &&
        place.season === episode.season &&
        nameKey(titles.get(place.titleId)?.name ?? '') === key,
    )?.titleId ?? null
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
