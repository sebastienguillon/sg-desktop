import { describe, expect, it } from 'vitest';
import type { ParsedEpisode } from './parse-episode';
import { parseEpisode, readShowFolder, seasonOfFolder, settleLeading } from './parse-episode';

/** What a name says, as `show (year) | S01E02+E03 | title {version}`; `#101`: a leading number. */
function read(name: string): string {
  const episode: ParsedEpisode = parseEpisode(name, 2027);
  const show = `${episode.show}${episode.showYear === null ? '' : ` (${episode.showYear})`}`;
  const season = episode.season === null ? '' : `S${String(episode.season).padStart(2, '0')}`;
  const numbers = episode.numbers.map((n) => `E${String(n).padStart(2, '0')}`).join('+');
  const mark = [
    `${season}${numbers}`,
    episode.leading === null ? '' : `#${episode.leading.digits}`,
    episode.part === null ? '' : `p${episode.part}`,
    episode.aired ?? '',
  ]
    .filter((part) => part !== '')
    .join(' ');
  const version = episode.version === '' ? '' : ` {${episode.version}}`;
  return `${show} | ${mark} | ${episode.title}${version}`;
}

describe('parseEpisode', () => {
  it('reads seasons and episodes written S01E02', () => {
    expect(read('Late Desk - S01E01 - Pilot')).toBe('Late Desk | S01E01 | Pilot');
    expect(read('Work.Desk.S01E05.Night.Shift.720p.WEB-DL')).toBe(
      'Work Desk | S01E05 | Night Shift {720p WEB}',
    );
    expect(read('Harbor.Band.S01E01.WS.PDTV.XviD-TEAM')).toBe('Harbor Band | S01E01 |  {TV}');
    expect(read('Night Signal 1961 S02E05 The Quiet Clock')).toBe(
      'Night Signal (1961) | S02E05 | The Quiet Clock',
    );
  });

  it('reads the files that hold two episodes or more', () => {
    expect(read('Harbor Street - S05E20E21 - The Rainstorms')).toBe(
      'Harbor Street | S05E20+E21 | The Rainstorms',
    );
    expect(read('Show - S01E03-E04 - Two of Them')).toBe('Show | S01E03+E04 | Two of Them');
    expect(read('Night Signal [1x06-07] Lantern & Glass House')).toBe(
      'Night Signal | S01E06+E07 | Lantern & Glass House',
    );
  });

  it('reads the other ways of writing a season and an episode', () => {
    expect(read('Corner House 1x01 Quiet Morning')).toBe('Corner House | S01E01 | Quiet Morning');
    expect(read('Radio Desk [1.01] Pilot')).toBe('Radio Desk | S01E01 | Pilot');
    expect(read('Morning Desk Season 01 Episode 01 - A Room by the Pier')).toBe(
      'Morning Desk | S01E01 | A Room by the Pier',
    );
    expect(read('north.station.live.0102.720p.hdtv')).toBe(
      'North Station Live | S01E02 |  {720p HDTV}',
    );
    expect(read('0301 Harbor')).toBe(' | S03E01 | Harbor');
  });

  it('reads an episode numbered alone, whose season is its folder’s', () => {
    expect(read('Episode 3 - The Pitch')).toBe(' | E03 | The Pitch');
    expect(read('Signal Zero 1')).toBe('Signal Zero | E01 | ');
    expect(read('Episode 101 - First Light')).toBe(' | #101 | First Light');
    // A disc of a set is a part of it.
    expect(read('North Pier Contest Disc 1')).toBe(' | p1 | North Pier Contest');
  });

  it('keeps the numbers a name starts with, or holds between dashes, for the show to settle', () => {
    expect(read('051 - NH - Harbor Alarm')).toBe(' | #051 | Harbor Alarm');
    expect(read('01 The Cry of a Distant Bell')).toBe(' | #01 | The Cry of a Distant Bell');
    expect(read('034-Station Four Does Not Answer')).toBe(' | #034 | Station Four Does Not Answer');
    expect(read('101a Red Tide')).toBe(' | #101 p1 | Red Tide');
    expect(read('Copper Ridge - 321 - Long Night (Part 2, Owen)')).toBe(
      'Copper Ridge | #321 p2 | Long Night (Part 2, Owen)',
    );
    expect(read('Meadow Lane 101 (11-24-08)')).toBe('Meadow Lane | #101 | ');
    expect(read('3 Finding Moss')).toBe(' |  | 3 Finding Moss');
  });

  it('reads the day a show was on, for the shows numbered by day', () => {
    expect(read('Night.Desk.2016.03.16.Paul.Mercer.EXTENDED.720p.WEBRip')).toBe(
      'Night Desk | 2016-03-16 | Paul Mercer {Extended 720p WEB}',
    );
  });

  it('reads a season said alone', () => {
    expect(read('Glass Mirror - S02 - Special Winter Storm')).toBe(
      'Glass Mirror | S02 | Special Winter Storm',
    );
  });

  it('leaves out the sites and the groups that released the file', () => {
    expect(read('www.example.com - Show.S01E02.HDTV')).toBe('Show | S01E02 |  {HDTV}');
    expect(read('[Team-Alpha]_Sky_Voyager_-_01')).toBe('Sky Voyager | #01 | ');
    expect(read('The.Lab.Desk.S04.The.Last.Signal.PROPER.HDTV.x264-GROUP')).toBe(
      'The Lab Desk | S04 | The Last Signal {HDTV}',
    );
  });

  it('gives the name of a file numbered by nothing as its title', () => {
    expect(read('Tin Toy - Starlight episode III')).toBe(' |  | Tin Toy - Starlight episode III');
  });
});

describe('seasonOfFolder', () => {
  it('reads the season a folder holds', () => {
    expect(seasonOfFolder('Season 2')).toBe(2);
    expect(seasonOfFolder('Series 3')).toBe(3);
    expect(seasonOfFolder('S04')).toBe(4);
    expect(seasonOfFolder('5')).toBe(5);
    expect(seasonOfFolder('Season II')).toBe(2);
    expect(seasonOfFolder('Specials')).toBe(0);
    expect(seasonOfFolder('Copper Ridge - Season 1')).toBe(1);
    expect(seasonOfFolder('Glass.Mirror.Season.5.S05.1080p')).toBe(5);
    expect(seasonOfFolder('River Town (Season 02) [720p]')).toBe(2);
  });

  it('reads none in a folder of several seasons, or of none', () => {
    expect(seasonOfFolder('Season 1, 2 Complete')).toBeNull();
    expect(seasonOfFolder('Show S01-S02')).toBeNull();
    expect(seasonOfFolder('Extras')).toBeNull();
  });
});

describe('readShowFolder', () => {
  it('reads the show and its year, without what says which seasons are in it', () => {
    expect(readShowFolder('Lantern Bay (2006)', 2027)).toEqual({
      name: 'Lantern Bay',
      year: 2006,
    });
    expect(readShowFolder('West.Manor.2015.COMPLETE.SERIES.720p.WEB.WEBRip', 2027)).toEqual({
      name: 'West Manor',
      year: 2015,
    });
    expect(readShowFolder('Paper Circus - Seasons 1-2 + Extras', 2027)).toEqual({
      name: 'Paper Circus',
      year: null,
    });
    expect(readShowFolder('NHTV Season 1', 2027)).toEqual({ name: 'NHTV', year: null });
    expect(readShowFolder('Bonus', 2027)).toEqual({ name: 'Bonus', year: null });
  });

  it('reads the show of a folder made for one episode', () => {
    expect(readShowFolder('VEX.S01E02.720p.WEB', 2027)).toEqual({ name: 'VEX', year: null });
  });

  it('reads past what starts the name of a folder that only orders it', () => {
    expect(readShowFolder('1. First Voyage', 2027).name).toBe('First Voyage');
    expect(readShowFolder('2021-03-14.The Late Evening Show', 2027).name).toBe(
      'The Late Evening Show',
    );
  });
});

describe('settleLeading', () => {
  const leading = (digits: string, folderSeason: number | null = null) => ({
    n: Number(digits),
    digits,
    folderSeason,
  });

  it('reads three digits as a season and an episode when all of them can be', () => {
    expect(settleLeading([leading('101'), leading('214'), leading('550', 5)])).toBe(
      'season-episode',
    );
  });

  it('reads them as the number of the episode in the show otherwise', () => {
    expect(settleLeading([leading('001'), leading('084')])).toBe('episode');
    expect(settleLeading([leading('100'), leading('101')])).toBe('episode');
    expect(settleLeading([leading('201', 1)])).toBe('episode');
    expect(settleLeading([leading('01'), leading('02')])).toBe('episode');
  });
});
