import type { TmdbEpisode as EpisodeOnTmdb } from '../lookup/tmdb';
import { nameKey } from '../text/fold';

/** Where an episode of the catalogue is in its show, and what it is called. */
export interface PlaceToMatch {
  readonly titleId: number;
  readonly season: number | null;
  readonly number: number | null;
  readonly aired: string | null;
  /** Its title and its other titles, as read from file names, typed or given by TMDb. */
  readonly names: readonly string[];
}

/**
 * How an episode was found: by its season and number (`place`), by its number alone in a show that
 * TMDb has in one season (`number`), by its day (`day`), or by its title (`title`).
 */
export type MatchedBy = 'place' | 'number' | 'day' | 'title';

export interface EpisodeMatch {
  readonly episode: EpisodeOnTmdb;
  readonly by: MatchedBy;
}

/** `Episode 3`, `Épisode 3`, `Folge 3`: what TMDb calls an episode it has no title for. */
const NO_TITLE = /^(?:episode|épisode|episodio|episódio|folge|aflevering)\s+\d+$/iu;

/**
 * The episode on TMDb that each episode of the catalogue is, by its id; those it finds none for
 * are left out. An episode is found by its season and number; one numbered without a season, when
 * TMDb has the show in one season; one placed by the day it was on, when TMDb has one episode of
 * that day.
 *
 * An episode without a season found by none of these, as one numbered through all the seasons
 * (`084 - The Umbrella`), is then found by its title: when TMDb has exactly one episode by
 * exactly that title, and no other episode of the catalogue is that one. An episode placed by
 * nothing, and untitled, is not guessed at.
 */
export function matchEpisodes(
  places: readonly PlaceToMatch[],
  found: readonly EpisodeOnTmdb[],
): Map<number, EpisodeMatch> {
  const byPlace = new Map(found.map((episode) => [`${episode.season}x${episode.number}`, episode]));
  const byDay = Map.groupBy(
    found.filter((episode) => episode.aired !== null),
    (episode) => episode.aired,
  );
  const seasons = new Set(found.map((episode) => episode.season).filter((season) => season > 0));
  const [only] = seasons.size === 1 ? seasons : [];
  const matches = new Map<number, EpisodeMatch>();
  for (const place of places) {
    if (place.number !== null) {
      const season = place.season ?? only;
      const episode = season === undefined ? undefined : byPlace.get(`${season}x${place.number}`);
      if (episode !== undefined) {
        matches.set(place.titleId, { episode, by: place.season === null ? 'number' : 'place' });
      }
    } else if (place.aired !== null) {
      const thatDay = byDay.get(place.aired) ?? [];
      const [episode] = thatDay;
      if (thatDay.length === 1 && episode !== undefined) {
        matches.set(place.titleId, { episode, by: 'day' });
      }
    }
  }
  for (const [titleId, episode] of matchByTitle(places, found, matches)) {
    matches.set(titleId, { episode, by: 'title' });
  }
  return matches;
}

/**
 * The episodes without a season that `matches` does not hold, found by their titles (see
 * `matchEpisodes`); none takes an episode of TMDb that another episode is already, or would be.
 */
function matchByTitle(
  places: readonly PlaceToMatch[],
  found: readonly EpisodeOnTmdb[],
  matches: ReadonlyMap<number, EpisodeMatch>,
): Map<number, EpisodeOnTmdb> {
  const byTitle = Map.groupBy(
    found.filter((episode) => nameKey(titleOnTmdb(episode)) !== ''),
    (episode) => nameKey(titleOnTmdb(episode)),
  );
  const taken = new Set(Array.from(matches.values(), (match) => match.episode.tmdbId));
  const claims = new Map<number, number[]>();
  const picked = new Map<number, EpisodeOnTmdb>();
  for (const place of places) {
    if (place.season !== null || matches.has(place.titleId)) {
      continue;
    }
    const candidates = new Map<number, EpisodeOnTmdb>();
    for (const name of place.names) {
      for (const episode of byTitle.get(nameKey(name)) ?? []) {
        candidates.set(episode.tmdbId, episode);
      }
    }
    const [episode] = candidates.values();
    if (candidates.size !== 1 || episode === undefined || taken.has(episode.tmdbId)) {
      continue;
    }
    picked.set(place.titleId, episode);
    claims.set(episode.tmdbId, [...(claims.get(episode.tmdbId) ?? []), place.titleId]);
  }
  // Two episodes of the catalogue by one title: neither is guessed at.
  for (const claimants of claims.values()) {
    if (claimants.length > 1) {
      for (const titleId of claimants) {
        picked.delete(titleId);
      }
    }
  }
  return picked;
}

/** The title of an episode on TMDb, empty when it is one TMDb gives an episode without a title. */
export function titleOnTmdb(episode: EpisodeOnTmdb): string {
  const name = episode.name.trim();
  return NO_TITLE.test(name) ? '' : name;
}
