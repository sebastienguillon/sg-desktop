import { describe, expect, it } from 'vitest';
import type { TmdbEpisode } from '../lookup/tmdb';
import type { PlaceToMatch } from './match-episodes';
import { matchEpisodes, titleOnTmdb } from './match-episodes';

const onTmdb = (
  tmdbId: number,
  season: number,
  number: number,
  changes: Partial<TmdbEpisode> = {},
): TmdbEpisode => ({
  tmdbId,
  season,
  number,
  name: `Episode ${number}`,
  aired: null,
  runtimeMin: null,
  ...changes,
});

const place = (
  titleId: number,
  season: number | null,
  number: number | null,
  aired: string | null = null,
  names: readonly string[] = [],
): PlaceToMatch => ({ titleId, season, number, aired, names });

/** The TMDb id each title id was matched with. */
const matched = (
  places: readonly PlaceToMatch[],
  found: readonly TmdbEpisode[],
): Record<number, number> =>
  Object.fromEntries(
    Array.from(matchEpisodes(places, found), ([titleId, match]) => [titleId, match.episode.tmdbId]),
  );

/** How each title id was matched. */
const how = (
  places: readonly PlaceToMatch[],
  found: readonly TmdbEpisode[],
): Record<number, string> =>
  Object.fromEntries(
    Array.from(matchEpisodes(places, found), ([titleId, match]) => [titleId, match.by]),
  );

describe('matchEpisodes', () => {
  it('finds an episode by its season and number, specials too', () => {
    const found = [onTmdb(101, 1, 1), onTmdb(102, 1, 2), onTmdb(201, 2, 1), onTmdb(900, 0, 1)];

    expect(
      matched([place(1, 1, 2), place(2, 2, 1), place(3, 0, 1), place(4, 3, 1)], found),
    ).toEqual({ 1: 102, 2: 201, 3: 900 });
  });

  it('finds an episode numbered without a season when TMDb has the show in one season', () => {
    const one = [onTmdb(900, 0, 1), onTmdb(101, 1, 1), onTmdb(103, 1, 3)];
    const two = [...one, onTmdb(201, 2, 1)];

    expect(matched([place(1, null, 3)], one)).toEqual({ 1: 103 });
    expect(matched([place(1, null, 3)], two)).toEqual({});
  });

  it('finds an episode placed by its day when one episode was on that day', () => {
    const found = [
      onTmdb(1, 2014, 101, { aired: '2014-05-08' }),
      onTmdb(2, 2014, 102, { aired: '2014-05-13' }),
      onTmdb(3, 2014, 103, { aired: '2014-05-13' }),
    ];

    expect(
      matched([place(1, null, null, '2014-05-08'), place(2, null, null, '2014-05-13')], found),
    ).toEqual({ 1: 1 });
  });

  it('does not guess at an episode placed by nothing', () => {
    expect(matched([place(1, null, null), place(2, 1, null)], [onTmdb(101, 1, 1)])).toEqual({});
  });

  it('finds an episode numbered through all the seasons by its title', () => {
    const found = [
      onTmdb(501, 5, 22, { name: 'The Reverse' }),
      onTmdb(601, 6, 1, { name: 'The Umbrella' }),
      onTmdb(412, 4, 12, { name: 'The Quiet Hour' }),
      onTmdb(413, 4, 13, { name: 'Episode 4' }),
    ];
    const places = [
      // `084 - The Umbrella`: 84 is no number of TMDb's.
      place(1, null, 84, null, ['The Umbrella']),
      // `412 - The Quiet Hour`, spelled otherwise.
      place(2, null, 412, null, ['the quiet  hour!']),
      // Found by another of its names.
      place(3, null, null, null, ['Reverse Day', 'The Reverse']),
      // TMDb gives this one no title.
      place(4, null, 413, null, ['Episode 4']),
      // In a season: not looked for by its title.
      place(5, 2, 9, null, ['The Umbrella']),
    ];

    expect(matched(places, found)).toEqual({ 1: 601, 2: 412, 3: 501 });
    expect(how(places, found)).toEqual({ 1: 'title', 2: 'title', 3: 'title' });
  });

  it('finds an episode by its title only when nothing else is that one episode of TMDb', () => {
    const found = [
      onTmdb(101, 1, 1, { name: 'Pilot' }),
      onTmdb(102, 1, 2, { name: 'The Return' }),
      onTmdb(201, 2, 1, { name: 'The Return' }),
      onTmdb(103, 1, 3, { name: 'The Trip' }),
    ];

    expect(
      matched(
        [
          // TMDb has two episodes by this title.
          place(1, null, 40, null, ['The Return']),
          // Found by its place, which another claims by its title.
          place(2, 1, 1, null, ['Pilot']),
          place(3, null, 41, null, ['Pilot']),
          // Two copies by one title.
          place(4, null, 42, null, ['The Trip']),
          place(5, null, 43, null, ['The Trip']),
        ],
        found,
      ),
    ).toEqual({ 2: 101 });
  });

  it('says how each episode was found', () => {
    const found = [
      onTmdb(101, 1, 1, { aired: '2001-01-01' }),
      onTmdb(102, 1, 2, { aired: '2001-01-08', name: 'Second' }),
      onTmdb(103, 1, 3, { aired: '2001-01-15', name: 'Third' }),
    ];

    expect(
      how(
        [
          place(1, 1, 1),
          place(2, null, 2),
          place(3, null, null, '2001-01-15'),
          place(4, null, null, null, ['Third ']),
        ],
        found,
      ),
    ).toEqual({ 1: 'place', 2: 'number', 3: 'day' });
  });
});

describe('titleOnTmdb', () => {
  it('is empty for what TMDb calls an episode it has no title for', () => {
    expect(titleOnTmdb(onTmdb(1, 1, 3))).toBe('');
    expect(titleOnTmdb(onTmdb(1, 1, 3, { name: 'Épisode 3' }))).toBe('');
    expect(titleOnTmdb(onTmdb(1, 1, 3, { name: 'Folge 12' }))).toBe('');
    expect(titleOnTmdb(onTmdb(1, 1, 3, { name: ' The Overcoat ' }))).toBe('The Overcoat');
    expect(titleOnTmdb(onTmdb(1, 1, 3, { name: 'Episode 3: The Return' }))).toBe(
      'Episode 3: The Return',
    );
  });
});
