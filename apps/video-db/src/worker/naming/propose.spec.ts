import { describe, expect, it } from 'vitest';
import type { NamedFile, ProposedFilm } from './propose';
import { proposeFilms } from './propose';

const MB = 1024 * 1024;

/** Files from `path` or `[path, megabytes, signature]`; 700 MB each unless said. */
function files(...entries: readonly (string | readonly [string, number, string?])[]): NamedFile[] {
  return entries.map((entry, index) => {
    const [path, megabytes, signature] = typeof entry === 'string' ? [entry, 700] : entry;
    const slash = path.lastIndexOf('/');
    const name = path.slice(slash + 1);
    return {
      id: index + 1,
      rootId: 1,
      dir: path.slice(0, Math.max(slash, 0)),
      name,
      ext: name.slice(name.lastIndexOf('.') + 1).toLowerCase(),
      size: megabytes * MB,
      signature: signature ?? `s1:${index}`,
    };
  });
}

/** Each film as `Name (year): 1 2/p1 3/extra`, the ids of its files with what they are. */
function told(films: readonly ProposedFilm[]): string[] {
  return films.map((film) => {
    const listed = film.files.map((file) => {
      if (file.extra) {
        return `${file.id}/extra`;
      }
      return file.part === null ? String(file.id) : `${file.id}/p${file.part}`;
    });
    return `${film.name}${film.year === null ? '' : ` (${film.year})`}: ${listed.join(' ')}`;
  });
}

const propose = (list: readonly NamedFile[]): ProposedFilm[] => proposeFilms(list, 2027);

describe('proposeFilms', () => {
  it('makes one film of the files with the same title and year, wherever they are', () => {
    const films = propose(
      files(
        'Quick Draw - 2001.mkv',
        'Quick Draw - 2001.mp4',
        "Henry Mercer's Holiday (1983).mp4",
        'Henry.Mercers.Holiday.1983/Henry.Mercers.Holiday.1983.1080p.BluRay.x264-GROUP.mp4',
        'Keller brothers/2010 - Red Dust.avi',
        'Keller brothers/2011 - Red Dust.mp4',
      ),
    );

    expect(told(films)).toEqual([
      "Henry Mercer's Holiday (1983): 3 4",
      'Quick Draw (2001): 1 2',
      'Red Dust (2010): 5',
      'Red Dust (2011): 6',
    ]);
    expect(films[0]?.files.map((file) => file.version)).toEqual(['', '1080p BluRay']);
  });

  it('takes a name without a year for the film of that name, when there is only one', () => {
    const films = propose(
      files(
        'Brooks, Owen/Copperfield.2006.720p.HDTV.x264-TEAM.mkv',
        'Brooks, Owen/Copperfield.avi',
        'Keller brothers/2010 - Red Dust.avi',
        'Keller brothers/2011 - Red Dust.mp4',
        'Red Dust.mkv',
        'Linden.mp4',
      ),
    );

    expect(told(films)).toEqual([
      'Copperfield (2006): 1 2',
      'Linden: 6',
      'Red Dust: 5',
      'Red Dust (2010): 3',
      'Red Dust (2011): 4',
    ]);
  });

  it('names a film with its accents and apostrophes when one of its files has them', () => {
    const [film] = propose(
      files(
        'Le.Pont.De.La.Riviere.1983.mkv',
        'Le.pont.de.la.rivière.1983.DVDRip.AC3.x264-CREW.mkv',
      ),
    );

    expect(film?.name).toBe('Le pont de la rivière');
  });

  it('keeps who directed when a file name says so', () => {
    const films = propose(
      files(
        'Vance, Martin/[Vance, Martin - 1984] Harbor Lights.avi',
        'Vance, Martin/Harbor.Lights.1984.1080p.BluRay.10bit.HEVC.EAC3-ALPHA.mkv',
        'Vance, Martin/[Mercer, Paul - 1976] The Crossing.avi',
        'Vance, Martin/Evening.Cafe.2016.1080p.BluRay.6CH.TEAM.mkv',
      ),
    );

    expect(films.map((film) => [film.name, film.director])).toEqual([
      // The folder of a person is no credit: actors have folders too.
      ['Evening Cafe', null],
      ['Harbor Lights', 'Martin Vance'],
      ['The Crossing', 'Paul Mercer'],
    ]);
  });

  it('makes files with the same content one film, whatever they are called', () => {
    const films = propose(
      files(
        [
          'Steel Bridge (1993) [1080p] {5.1}/Steel.Bridge.BluRay.1080p.x264.5.1.ENCODE.mp4',
          2100,
          'same',
        ],
        ['Steel Bridge 5 1 ENCODE.mp4', 2100, 'same'],
      ),
    );

    expect(told(films)).toEqual(['Steel Bridge (1993): 1 2']);
  });

  it('numbers the parts of a film that is split', () => {
    const films = propose(
      files(
        'Winter Creek (cd1).avi',
        'Winter Creek (cd2).avi',
        'Richter, Klaus/High Harbor (1982) CD2.avi',
        'Clara Reed 1 (2010).avi',
        'Clara Reed 2 (2010).avi',
      ),
    );

    expect(told(films)).toEqual([
      'Clara Reed (2010): 4/p1 5/p2',
      'High Harbor (1982): 3/p2',
      'Winter Creek: 1/p1 2/p2',
    ]);
  });

  it('takes `part 2` and a closing number for a sequel when the other parts are not there', () => {
    const films = propose(
      files(
        'Northbound Express.mkv',
        'Northbound Express part 2.mkv',
        'Northbound Express part 3.mkv',
        'Iron Warden 1987 BrRip.mp4',
        'Iron Warden 2 1990 BrRip.mp4',
        'The Harbor Boss - 1972.mp4',
        'The Harbor Boss 2 - 1974.mp4',
      ),
    );

    expect(told(films)).toEqual([
      'Iron Warden (1987): 4',
      'Iron Warden 2 (1990): 5',
      'Northbound Express: 1',
      'Northbound Express part 2: 2',
      'Northbound Express part 3: 3',
      'The Harbor Boss (1972): 6',
      'The Harbor Boss 2 (1974): 7',
    ]);
  });

  it('gives a film the extras of its folder', () => {
    const films = propose(
      files(
        ['Shadow Bridge (1999)/Shadow Bridge (1999) DC (1080p BluRay x265 10bit GROUP).mkv', 4400],
        ['Shadow Bridge (1999)/Featurettes/Opening.mkv', 12],
        ['Shadow Bridge (1999)/Featurettes/Trailer.mkv', 25],
        ['Silver.Parade.2001.DVDRip.Extended.Xvid-STUDIO/Silver.Parade-GROUP.avi', 720],
        [
          'Silver.Parade.2001.DVDRip.Extended.Xvid-STUDIO/Silver.Parade.Extras-LAB/Skits-LAB/1996-LAB.mkv',
          61,
        ],
        ['Glass Lantern (1997)/Glass Lantern (1997).mp4', 1450],
        ['Glass Lantern (1997)/Glass Lantern (1997) Sample.mp4', 15],
        ['Glass Lantern (1997)/Director Interview.mp4', 250],
        ['Alden and Whitaker in Winter/Paul Mercer interview.avi', 812],
        ['Alden and Whitaker in Winter/Alden & Whitaker in Winter.iso', 6900],
        ['Alden and Whitaker in Winter/Alden and Whitaker in Winter.1990.avi', 811],
        ['Cedar.Street.1999/Cedar.Street.1999.1080p.BluRay.x264.AC3-GROUP.mp4', 5600],
        ['Cedar.Street.1999/GROUP.mp4', 2],
      ),
    );

    expect(told(films)).toEqual([
      'Alden and Whitaker in Winter (1990): 11 10 9/extra',
      'Cedar Street (1999): 12 13/extra',
      'Glass Lantern (1997): 6 7/extra 8/extra',
      'Shadow Bridge (1999): 1 2/extra 3/extra',
      'Silver Parade (2001): 4 5/extra',
    ]);
    expect(films[0]?.files[1]?.version).toBe('ISO');
  });

  it('takes nothing for an extra at the top of a listed folder, or among several films', () => {
    const films = propose(
      files(
        ['Interview With The Keeper (1994).mkv', 3300],
        ['The Final Interview 1998.mkv', 780],
        ['Short film.mp4', 40],
        ['Keller, Owen/A Light on the Pier - LAB/A Light on the Pier.avi', 1600],
        ['Keller, Owen/A Light on the Pier - LAB/Turning the Tide.avi', 430],
      ),
    );

    expect(told(films)).toEqual([
      'A Light on the Pier: 4',
      'Interview With The Keeper (1994): 1',
      'Short film: 3',
      'The Final Interview (1998): 2',
      'Turning the Tide: 5',
    ]);
  });

  it('lists by itself an extra that goes with no film', () => {
    const films = propose(
      files(['Sample/clip.mkv', 20], ['Cold Harbor - 1996.mp4', 2900], ['Linden.mp4', 1800]),
    );

    expect(told(films)).toEqual(['Clip: 1', 'Cold Harbor (1996): 2', 'Linden: 3']);
  });

  it('lets a folder name the one film it holds, when the file says less', () => {
    const films = propose(
      files(
        'Harbor.1985.1080p.BluRay.x264-ENCODE/encode-harbor.mkv',
        'Night Ring (1999) [1080p]/Night.Ring.10th.Anniversary.Edition.1999.1080p.BrRip.x264.GROUP.mp4',
        'Richter, Klaus/Mein Langer Weg (1999, Klaus Richter)/Mein langer Weg - Otto Weber.avi',
        'Grant, Owen/Outpost (1986) [1080p]/Outpost - 1986.mp4',
        'Moretti, Carlo/A Handful Of Silver/A Handful Of Silver.avi',
        'Keller, Paul/amberfield.avi',
      ),
    );

    expect(films.map((film) => `${film.name} (${film.year ?? '-'}) ${film.source}`)).toEqual([
      'A Handful Of Silver (-) file',
      'Amberfield (-) file',
      'Harbor (1985) folder',
      'Mein Langer Weg (1999) folder',
      'Night Ring (1999) folder',
      'Outpost (1986) file',
    ]);
    expect(films[2]?.files[0]?.version).toBe('1080p BluRay');
  });

  it('makes one copy of the files of a DVD, named after the folder above', () => {
    const films = propose(
      files(
        'Vance, Martin/[Vance, Martin - 1997] Quiet Harbor.avi',
        ['Vance, Martin/[Vance, Martin - 1997] Quiet Harbor/VIDEO_TS/VIDEO_TS.VOB', 1],
        ['Vance, Martin/[Vance, Martin - 1997] Quiet Harbor/VIDEO_TS/VTS_01_0.VOB', 105],
        ['Vance, Martin/[Vance, Martin - 1997] Quiet Harbor/VIDEO_TS/VTS_01_1.VOB', 1074],
        ['Vance, Martin/[Vance, Martin - 1997] Quiet Harbor/VIDEO_TS/VTS_01_2.VOB', 880],
        ['Vance, Martin/[Vance, Martin - 1997] Quiet Harbor/VIDEO_TS/VTS_02_1.VOB', 150],
      ),
    );

    expect(told(films)).toEqual(['Quiet Harbor (1997): 1 4/p1 5/p2 2/extra 3/extra 6/extra']);
    expect(films[0]?.director).toBe('Martin Vance');
    expect(films[0]?.files[1]?.version).toBe('DVD');
  });

  it('keeps the folders of two listed folders apart', () => {
    const [first, second] = files(['Film (2001)/a.mkv', 900], ['Film (2001)/Sample.mkv', 10]);
    const films = propose([
      ...(first === undefined ? [] : [first]),
      ...(second === undefined ? [] : [{ ...second, rootId: 2 }]),
    ]);

    // The sample of another listed folder is not the extra of this film.
    expect(told(films)).toEqual(['Film (2001): 1', 'Sample: 2']);
  });

  it('proposes nothing for no file', () => {
    expect(propose([])).toEqual([]);
  });
});
