import { describe, expect, it } from 'vitest';
import type { NamedFile } from './propose';
import type { ProposedShow } from './propose-episodes';
import { proposeEpisodes } from './propose-episodes';

/** Files from their paths below the series folder; 300 MB each. */
function files(...paths: readonly string[]): NamedFile[] {
  return paths.map((path, index) => {
    const slash = path.lastIndexOf('/');
    const name = path.slice(slash + 1);
    return {
      id: index + 1,
      rootId: 1,
      dir: path.slice(0, Math.max(slash, 0)),
      name,
      ext: name.slice(name.lastIndexOf('.') + 1).toLowerCase(),
      size: 300 * 1024 * 1024,
      signature: `s1:${index}`,
    };
  });
}

/** Each show as `Name (year)`, then its episodes as `S01E02 Title: 1 2/p1 3/extra`. */
function told(shows: readonly ProposedShow[]): string[] {
  return shows.flatMap((show) => [
    `${show.name}${show.year === null ? '' : ` (${show.year})`}${
      show.extras.length === 0 ? '' : ` + extras ${show.extras.join(' ')}`
    }`,
    ...show.episodes.map((episode) => {
      const season = episode.season === null ? '' : `S${String(episode.season).padStart(2, '0')}`;
      const number = episode.number === null ? '' : `E${String(episode.number).padStart(2, '0')}`;
      const placed = `${season}${number}`;
      const mark = episode.aired ?? (placed === '' ? '--' : placed);
      const listed = episode.files.map((file) => {
        if (file.extra) {
          return `${file.id}/extra`;
        }
        return file.part === null ? String(file.id) : `${file.id}/p${file.part}`;
      });
      return `  ${mark} ${episode.name}: ${listed.join(' ')}`;
    }),
  ]);
}

const propose = (list: readonly NamedFile[]): ProposedShow[] => proposeEpisodes(list, 2027);

describe('proposeEpisodes', () => {
  it('makes a show of each folder, named after it, and an episode of each number', () => {
    const shows = propose(
      files(
        'Lantern Bay (2006)/Season 1/The Lantern Bay - 1x01 - Foghorn.avi',
        'Lantern Bay (2006)/Season 1/The Lantern Bay - 1x02 - Driftwood.avi',
        'Lantern Bay (2006)/Season 2/01 - Call of the Harbor.avi',
        'stfv/stfv 1x1 North Crossing.avi',
      ),
    );

    expect(told(shows)).toEqual([
      'Lantern Bay (2006)',
      '  S01E01 Foghorn: 1',
      '  S01E02 Driftwood: 2',
      '  S02E01 Call of the Harbor: 3',
      'Stfv',
      '  S01E01 North Crossing: 4',
    ]);
    expect(shows[0]?.source).toBe('folder');
  });

  it('makes copies of the files of the same episode, and of a file of two episodes a file of both', () => {
    const shows = propose(
      files(
        'Harbor Street/Season 5/Harbor Street - S05E20E21 - The Rainstorms.avi',
        'Harbor Street/Harbor.Street.S05E20.720p.WEB.mkv',
        'Harbor Street/Harbor.Street.S05E21.720p.WEB.mkv',
      ),
    );

    expect(told(shows)).toEqual([
      'Harbor Street',
      '  S05E20 The Rainstorms: 1 2',
      '  S05E21 The Rainstorms: 1 3',
    ]);
    expect(shows[0]?.episodes[0]?.files.map((file) => file.version)).toEqual(['', '720p WEB']);
  });

  it('reads the episode of a file named by nothing from the folder of its release', () => {
    const shows = propose(
      files(
        'North Harbor/North.Harbor.S20E13.1080p.WEB.h264-GROUP/3921c7da03.mkv',
        'North Harbor/North.Harbor.S20E13.1080p.WEB.h264-GROUP/Sample/sample.mkv',
      ),
    );

    expect(told(shows)).toEqual(['North Harbor', '  S20E13 : 1 2/extra']);
  });

  it('makes the files of an Extras folder, trailers and interviews extras of the show', () => {
    const shows = propose(
      files(
        'Station Five/Station.Five.S01E01.mkv',
        'Station Five/Extras/Making Station Five.mkv',
        'Station Five/Station.Five.Trailer.mkv',
        'Tin Toy/Tin Toy S01 Extras_Behind The Scenes.avi',
        'Tin Toy/Tin Toy S01E01.avi',
      ),
    );

    expect(told(shows)).toEqual([
      'Station Five + extras 2 3',
      '  S01E01 : 1',
      'Tin Toy + extras 4',
      '  S01E01 : 5',
    ]);
  });

  it('does not take the show called Bonus for extras', () => {
    const shows = propose(files('Bonus/Bonus Season 2/Bonus - 2x01 - Guest Appearance.avi'));

    expect(told(shows)).toEqual(['Bonus', '  S02E01 Guest Appearance: 1']);
  });

  it('settles the numbers names start with: a season and an episode, or the episode in the show', () => {
    const shows = propose(
      files(
        'Copper & Ridge/Season 5/541 Late Ferry.mpg',
        'Copper & Ridge/Season 5/550 Fog Bell.avi',
        'Copper & Ridge/101a Red Tide.avi',
        'Copper & Ridge/101b Red Bay.mpg',
        'Harbor Street/084 - The Umbrella.avi',
        'Night Signal/Season II/034-Station Four Does Not Answer.avi',
        'Studio Five/Season 3/01 High Window.mp4',
      ),
    );

    expect(told(shows)).toEqual([
      'Copper & Ridge',
      '  S01E01 Red Tide: 3/p1 4/p2',
      '  S05E41 Late Ferry: 1',
      '  S05E50 Fog Bell: 2',
      'Harbor Street',
      '  E84 The Umbrella: 5',
      'Night Signal',
      '  E34 Station Four Does Not Answer: 6',
      'Studio Five',
      '  S03E01 High Window: 7',
    ]);
  });

  it('keeps the parts of an episode only when it has several', () => {
    const shows = propose(
      files(
        'Copper/Copper Ridge - 321 - Long Night (Part 1, Owen).mpg',
        'Copper/Copper Ridge - 321 - Long Night (Part 2, Owen).mpg',
        'Show/Show - S01E05 - The Big One (Part 1).avi',
        'Show/Show - S01E06 - The Big One (Part 2).avi',
      ),
    );

    expect(told(shows)).toEqual([
      'Copper',
      '  S03E21 Long Night (Part 1, Owen): 1/p1 2/p2',
      'Show',
      '  S01E05 The Big One (Part 1): 3',
      '  S01E06 The Big One (Part 2): 4',
    ]);
  });

  it('dates the episodes of the shows numbered by day', () => {
    const shows = propose(
      files(
        'Night Desk/Night Desk - 2014-05-08 - Clara Novak.avi',
        'Night Desk/Night.Desk.2016.03.24.Clara.Novak.720p.HDTV.x264-TEAM.mkv',
      ),
    );

    expect(told(shows)).toEqual([
      'Night Desk',
      '  2014-05-08 Clara Novak: 1',
      '  2016-03-24 Clara Novak: 2',
    ]);
  });

  it('makes an episode without a number of a file numbered by nothing, one per season', () => {
    const shows = propose(
      files(
        'Studio Five/Season 1/clip a.mp4',
        'Studio Five/Season 3/clip a.mp4',
        'Studio Five/Studio Five - Live.avi',
      ),
    );

    expect(told(shows)).toEqual([
      'Studio Five',
      '  S01 Clip A: 1',
      '  S03 Clip A: 2',
      '  -- Live: 3',
    ]);
  });

  it('titles an episode without a number without its show in front, where a dash sets it apart', () => {
    const shows = propose(
      files(
        'Bright Lane/Bright Lane And Back.avi',
        'Bright Lane/Bright.Lane-Live.avi',
        'Bright Lane/Bright Lane – Winter Greetings.avi',
        'Bright Lane/Bright Lane.avi',
      ),
    );

    expect(told(shows)).toEqual([
      'Bright Lane',
      '  -- Bright Lane: 4',
      '  -- Bright Lane And Back: 1',
      '  -- Live: 2',
      '  -- Winter Greetings: 3',
    ]);
  });

  it('makes one episode of the files of a DVD folder, in parts', () => {
    const shows = propose(
      files(
        'Flatmates/Flatmates DVD 1 (Season 1)/VIDEO_TS/VTS_01_1.VOB',
        'Flatmates/Flatmates DVD 1 (Season 1)/VIDEO_TS/VTS_01_2.VOB',
      ),
    );

    expect(told(shows)).toEqual(['Flatmates', '  S01 Flatmates DVD 1: 1/p1 2/p2']);
  });

  it('makes a show of each folder of a person', () => {
    const shows = propose(
      files(
        'Patel, Samir/Sidestage/Sidestage - 1x01 - Owen Grant.avi',
        'Patel, Samir/Short Notice/Short Notice - S01E01.avi',
      ),
    );

    expect(told(shows)).toEqual([
      'Short Notice',
      '  S01E01 : 2',
      'Sidestage',
      '  S01E01 Owen Grant: 1',
    ]);
  });

  it('makes several shows of a folder whose folders are other shows with the same numbers', () => {
    const shows = propose(
      files(
        'Starliner/1. First Voyage/Season 1/Starliner - 1x01 - First Contact.avi',
        'Starliner/3. Deep Orbit/Season 1/Starliner DO - 1x01 - Outer Rim.avi',
      ),
    );

    expect(told(shows)).toEqual([
      'Starliner Deep Orbit',
      '  S01E01 Outer Rim: 2',
      'Starliner First Voyage',
      '  S01E01 First Contact: 1',
    ]);
  });

  it('groups the files at the top of the series folder by the show their names give', () => {
    const shows = propose(
      files(
        'Northward.S01E01.720p.HDTV.mkv',
        'Northward.S01E02.720p.HDTV.mkv',
        'Bramble - S01E01.mkv',
      ),
    );

    expect(told(shows)).toEqual([
      'Bramble',
      '  S01E01 : 3',
      'Northward',
      '  S01E01 : 1',
      '  S01E02 : 2',
    ]);
    expect(shows[0]?.source).toBe('file');
  });
});
