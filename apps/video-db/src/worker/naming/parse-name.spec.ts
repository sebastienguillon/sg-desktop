import { describe, expect, it } from 'vitest';
import { foldText, nameKey } from '../text/fold';
import { firstNameFirst, parseName } from './parse-name';

const parse = (name: string, people: readonly string[] = []) =>
  parseName(name, { maxYear: 2027, people });
/** `Title (year)` as `parseName` reads it, for tables of names. */
const read = (name: string, people: readonly string[] = []): string => {
  const { title, year } = parse(name, people);
  return year === null ? title : `${title} (${year})`;
};

describe('foldText', () => {
  it('ignores case, accents, apostrophes and punctuation', () => {
    expect(foldText("L'Année des Lanternes")).toBe('lannee des lanternes');
    expect(foldText('Henry.Mercers_Holiday')).toBe('henry mercers holiday');
    expect(foldText("Henry Mercer's Holiday")).toBe('henry mercers holiday');
    expect(foldText('Alden & Whitaker')).toBe('alden and whitaker');
    expect(foldText('  Cœur  de  Straße ')).toBe('coeur de strasse');
    expect(foldText('!!!')).toBe('');
  });

  it('gives two spellings of a name one key', () => {
    expect(nameKey('Fleurs.d.hiver.sur.pierres.grises')).toBe(
      nameKey("Fleurs d'hiver sur pierres grises"),
    );
    expect(nameKey('The Tall, the Quiet and the Bold')).toBe(
      nameKey('The Tall The Quiet And The Bold'),
    );
  });
});

describe('parseName', () => {
  it('reads who directed, the year and the title out of a leading bracket', () => {
    expect(parse('[Vance, Martin - 1988] Morning Fog')).toMatchObject({
      title: 'Morning Fog',
      year: 1988,
      director: 'Martin Vance',
    });
    expect(parse('[Moretti, Carlo, 1973] Red Harbor').director).toBe('Carlo Moretti');
    expect(parse('[Delacroix, Jean-Luc - 1982] - Solitude')).toMatchObject({
      title: 'Solitude',
      year: 1982,
      director: 'Jean-Luc Delacroix',
    });
    expect(parse('[Kowalski, Victor - 1968] 2001 A Distant Voyage')).toMatchObject({
      title: '2001 A Distant Voyage',
      year: 1968,
    });
    expect(parse('[Moretti, Carlo, 2004] The.Navigator').title).toBe('The Navigator');
  });

  it('drops the site a file came from, and keeps any other leading bracket', () => {
    expect(read('[example.net] Le Voyageur')).toBe('Le Voyageur');
    expect(read('[LOG] 2007')).toBe('[LOG] (2007)');
  });

  it.each([
    ['1984 - Red Valley', 'Red Valley (1984)'],
    ['Cold Harbor - 1996', 'Cold Harbor (1996)'],
    ['Stormbound! - 1980', 'Stormbound! (1980)'],
    ['Shadow Bridge (1999)', 'Shadow Bridge (1999)'],
    ['Night Signals [1983]', 'Night Signals (1983)'],
    ['Broadcast {1976} by Team Alpha', 'Broadcast (1976)'],
    ['Les Grands Ponts(1996)', 'Les Grands Ponts (1996)'],
    ['Red Moon, 1996', 'Red Moon (1996)'],
    ['12 Quiet Men 1957', '12 Quiet Men (1957)'],
    ['74 2014 720p BRRip x264 AAC-GROUP', '74 (2014)'],
    ['Linden', 'Linden'],
    ['House of Fog ()', 'House of Fog'],
    ['La_Maison_Du_Port_(1983)', 'La Maison Du Port (1983)'],
    ['Week-end à Dunkerque (Henri Moreau, 1964)', 'Week-end à Dunkerque (1964)'],
    ['Is Lyon Sleeping  (War Drama 1966)  Paul Moreau', 'Is Lyon Sleeping (1966)'],
    ['King Of The Harbors [Claire Bennett] (1978)  Classics', 'King Of The Harbors (1978)'],
    ["L'An 02 (Martin - Paul) de Jacques Moreau - 1972", "L'An 02 (1972)"],
    ['La rivière (Gérard Moreau et Pierre Martin) ', 'La rivière'],
    ['Owen Keller A Directors Journey-1995_PC', 'Owen Keller A Directors Journey (1995)'],
  ])('reads %s as %s', (name, expected) => {
    expect(read(name)).toBe(expected);
  });

  it('tells a year from a number of the title', () => {
    expect(read('2019 Beyond the Harbor Wall (1983)')).toBe('2019 Beyond the Harbor Wall (1983)');
    expect(read('Star Race 2000 (1975)')).toBe('Star Race 2000 (1975)');
    expect(read('Star Race 2000 1975')).toBe('Star Race 2000 (1975)');
    expect(read('2001 A Distant Voyage')).toBe('2001 A Distant Voyage');
    expect(read('Glass City 2049 2017')).toBe('Glass City 2049 (2017)');
    expect(read('Glass City 2049')).toBe('Glass City 2049');
    expect(read('Midnight Road 2000')).toBe('Midnight Road (2000)');
    expect(read('Midnight Road 2 2001')).toBe('Midnight Road 2 (2001)');
  });

  it.each([
    ['Glass.City.1986.Final.Cut.1080p.BluRay.x265-GROUP', 'Glass City (1986)'],
    ['Operation.Harbor.20181080p.WEB-DL.x264.[Multi-Subs]', 'Operation Harbor (2018)'],
    ['North.Wardens.2.2018.1080p.WEB-DL.H264.AC3-TEAM[SRC]', 'North Wardens 2 (2018)'],
    ['Shadow.of.the.Pier.1976.(J-Paul.Moreau).1080p.BRRip', 'Shadow of the Pier (1976)'],
    ['Lanterns[2007]DvDrip.AC3[Eng]-CREW', 'Lanterns (2007)'],
    ['Harbor.Lane.DVDRip(2001)', 'Harbor Lane (2001)'],
    ['Bo .1971.DVDRip.XviD.AC3-LAB', 'Bo (1971)'],
    ['Cold Water.2005.BRRip', 'Cold Water (2005)'],
    ['winter harbor 1971-encode', 'Winter Harbor (1971)'],
    ['red tide 2011  -team', 'Red Tide (2011)'],
    ['Uncut.Glass.2019.1080p.WEB-DL.DDP5.1.x265-HEVC-NET[SRC]', 'Uncut Glass (2019)'],
    ['Drifting.1980.720p.WEB-DL.AAC2.0.H.264-ALPHA', 'Drifting (1980)'],
    [
      'W4lk1ng P4st H4rb0r (BDrip 1080p ENG-ITA) Multisub x264 (1999)',
      'W4lk1ng P4st H4rb0r (1999)',
    ],
    ['KTX.1138.1971.1080p.Bluray.Multilanguage', 'KTX 1138 (1971)'],
  ])('reads the release name %s as %s', (name, expected) => {
    expect(read(name)).toBe(expected);
  });

  it('ends a title without a year where the release words start', () => {
    expect(read("Arthur's Way BrRip group")).toBe("Arthur's Way");
    expect(read('Harbor En-Fr 1080p x264 AC3-2.0')).toBe('Harbor');
    expect(read('Fleurs.d.hiver.sur.pierres.grises.FRENCH.DVDRip.x264.AC3-TEAM')).toBe(
      "Fleurs d'hiver sur pierres grises",
    );
    expect(read('SUMMER HARBOR UNCUT ORIGINAL VHS RIP')).toBe('Summer Harbor');
    expect(read('Who Crossed Winter Bridge uncensored')).toBe('Who Crossed Winter Bridge');
  });

  it('keeps words that titles hold too', () => {
    expect(read("Spider's Web")).toBe("Spider's Web");
    expect(read('The French Harbor')).toBe('The French Harbor');
    expect(read('The Final Cut (2008)')).toBe('The Final Cut (2008)');
    expect(read('Uncut Glass')).toBe('Uncut Glass');
    expect(read('Interview With The Keeper (1994)')).toBe('Interview With The Keeper (1994)');
  });

  it('keeps the dots that are not separators', () => {
    expect(read('[Kowalski, Victor - 1964] Dr. Moreau')).toBe('Dr. Moreau (1964)');
    expect(read('N.Y. Midnight 1997')).toBe('N.Y. Midnight (1997)');
    expect(read('Le Voyage De St.Malo')).toBe('Le Voyage De St Malo');
  });

  it('puts back the apostrophe that release names drop, and the capitals', () => {
    expect(read('l.oiseau.1973.french.1080p.bluray.x264-group')).toBe("L'oiseau (1973)");
    expect(read('Nuit d hiver')).toBe("Nuit d'hiver");
    expect(read('the quiet river 1992')).toBe('The Quiet River (1992)');
    expect(read('RUN NORTHWARD RUN')).toBe('Run Northward Run');
    expect(read('VCR (1994 Comedy) Owen Brooks')).toBe('VCR (1994)');
  });

  it('reads who directed after the year, in `Title - year - Name` alone', () => {
    expect(parse("Les Nuits d'argent - 1964 - Henri Delacroix")).toMatchObject({
      title: "Les Nuits d'argent",
      year: 1964,
      director: 'Henri Delacroix',
    });
    expect(parse("Le Pont d'hiver est fermé - 1982 - Jean-Marie Moreau").director).toBe(
      'Jean-Marie Moreau',
    );
    expect(parse('La Rue du port - 1961 - Moreau - Delacroix').director).toBeNull();
    expect(parse('Shadows Of Winter 1992 - Cold Sea').director).toBeNull();
    expect(parse('Northern Lights 2005 - encode').director).toBeNull();
    expect(parse('The Lantern 2006 AC3 - Team').director).toBeNull();
    expect(parse('Iron Bridge - 1996 - Directors Cut').director).toBeNull();
  });

  it('says what tells a copy from another', () => {
    expect(parse('Glass.City.1986.Final.Cut.HDR.1080p.UHD.BluRay.x265').version).toBe(
      'Final Cut 1080p BluRay HDR',
    );
    expect(parse('Shadow Bridge (1999) DC (1080p BluRay x265 10bit GROUP)').version).toBe(
      "Director's Cut 1080p BluRay",
    );
    expect(parse('Iron Bridge Directors Cut 1996')).toMatchObject({
      title: 'Iron Bridge',
      version: "Director's Cut",
    });
    expect(parse('The Ferryman Extended Cut (2000) [1080p]')).toMatchObject({
      title: 'The Ferryman',
      version: 'Extended 1080p',
    });
    expect(parse('[Vance, Martin - 2000] Paper Boats [NL subs]')).toMatchObject({
      title: 'Paper Boats',
      version: 'NL subs',
    });
    expect(parse('Owen_Brooks_NightWalk_1280x720').version).toBe('720p');
    expect(parse('Cold Harbor - 1996').version).toBe('');
  });

  it('numbers the parts of a film', () => {
    expect(parse('Winter Creek (cd1)')).toMatchObject({
      title: 'Winter Creek',
      part: { n: 1, sure: true },
    });
    expect(parse('matin de pluie cd2')).toMatchObject({
      title: 'Matin De Pluie',
      part: { n: 2, sure: true },
    });
    expect(parse('Martin Vance - A Portrait [2011] CD1')).toMatchObject({
      title: 'Martin Vance - A Portrait',
      year: 2011,
      part: { n: 1, sure: true },
    });
    expect(parse('TV.Archive.2013.Martin.Vance.A.Portrait.2of2.720p.HDTV')).toMatchObject({
      title: 'TV Archive',
      part: { n: 2, sure: true },
    });
  });

  it('is not sure that `part 2` or a closing number is a part', () => {
    expect(parse('Northbound Express part 2')).toMatchObject({
      title: 'Northbound Express part 2',
      stem: 'Northbound Express',
      part: { n: 2, sure: false },
    });
    expect(parse('Iron Trail First Crossing Part II 1985 1080p BluRay')).toMatchObject({
      title: 'Iron Trail First Crossing Part II',
      stem: 'Iron Trail First Crossing',
      part: { n: 2, sure: false },
    });
    expect(parse('Clara Reed 1 (2010)')).toMatchObject({
      title: 'Clara Reed 1',
      stem: 'Clara Reed',
      part: { n: 1, sure: false },
    });
    expect(parse('The Brass Bell 2 - The Foggy Pier').part).toBeNull();
  });

  it('drops the name of the person whose folder the file is in, where it stands alone', () => {
    const richter = ['Klaus Richter'];
    expect(read('Klaus Richter - Winter Crossing (1977)', richter)).toBe('Winter Crossing (1977)');
    expect(read('The Mystery of Iron Bridge, Klaus Richter, 1974', richter)).toBe(
      'The Mystery of Iron Bridge (1974)',
    );
    expect(read('Francois Moreau - Sous La Pluie - 2001 - França', ['François Moreau'])).toBe(
      'Sous La Pluie (2001)',
    );
    expect(read('Sands - David Keller Sci-Fi Eng 720p [H264-mp4]', ['David Keller'])).toBe('Sands');
    expect(read('Klaus Richter', richter)).toBe('Klaus Richter');
    expect(read('Klaus Richter Paints a Boat', richter)).toBe('Klaus Richter Paints a Boat');
  });

  it('reads nothing from nothing', () => {
    expect(parse('')).toEqual({
      title: '',
      year: null,
      director: null,
      part: null,
      stem: '',
      version: '',
    });
    expect(parse('(1999)')).toMatchObject({ title: '', year: 1999 });
  });
});

describe('firstNameFirst', () => {
  it('turns around a name written last name first', () => {
    expect(firstNameFirst('Keller, Jean Pierre')).toBe('Jean Pierre Keller');
    expect(firstNameFirst('Harbor Crew')).toBe('Harbor Crew');
    expect(firstNameFirst('Bright, Quiet, Calm')).toBe('Bright, Quiet, Calm');
  });
});
