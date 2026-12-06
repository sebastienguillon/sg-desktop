import type { SortOrder } from '@shared/model';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '../database/database';
import { openDatabase } from '../database/database';
import { FilesRepository } from '../library/files-repository';
import { RootsRepository } from '../library/roots-repository';
import { parseQuery } from './query';
import { SearchService } from './search-service';

describe('parseQuery', () => {
  it('takes each word as text to find', () => {
    expect(parseQuery('  glass   city ')).toEqual([
      { kind: 'text', text: 'glass', negated: false },
      { kind: 'text', text: 'city', negated: false },
    ]);
  });

  it('keeps quoted words together, closed or not', () => {
    expect(parseQuery('"glass city" 1986')).toEqual([
      { kind: 'text', text: 'glass city', negated: false },
      { kind: 'text', text: '1986', negated: false },
    ]);
    expect(parseQuery('"glass cit')).toEqual([{ kind: 'text', text: 'glass cit', negated: false }]);
  });

  it('reads is: filters, whatever their case, and takes unknown ones as text', () => {
    expect(parseQuery('is:missing IS:Duplicate is:nonsense')).toEqual([
      { kind: 'is', filter: 'missing', negated: false },
      { kind: 'is', filter: 'duplicate', negated: false },
      { kind: 'text', text: 'is:nonsense', negated: false },
    ]);
  });

  it('excludes what a minus leads, and takes a lone minus as text', () => {
    expect(parseQuery('-sample -"the making of" -is:missing -')).toEqual([
      { kind: 'text', text: 'sample', negated: true },
      { kind: 'text', text: 'the making of', negated: true },
      { kind: 'is', filter: 'missing', negated: true },
      { kind: 'text', text: '-', negated: false },
    ]);
  });

  it('finds nothing to look for in an empty search, or in quotes alone', () => {
    expect(parseQuery('')).toEqual([]);
    expect(parseQuery('  ""  ')).toEqual([]);
  });
});

describe('SearchService', () => {
  let db: Db;
  let files: FilesRepository;
  let search: SearchService;
  let rootId: number;

  const BY_NAME: SortOrder = { field: 'name', direction: 'asc' };

  /** Adds a file; its content is its path unless `content` says otherwise. */
  const add = (
    relPath: string,
    options: { size?: number; mtimeMs?: number; content?: string | null } = {},
  ): number => {
    const { size = 1000, mtimeMs = 0, content = relPath } = options;
    return files.insert(
      rootId,
      { relPath, size, mtimeMs, fileId: null },
      content === null
        ? { signature: null, readError: 'unreadable' }
        : { signature: `s1:${content}`, readError: null },
      0,
    );
  };
  /** The names found, in order. */
  const find = (query: string, sort = BY_NAME): string[] => {
    const ids = Array.from(search.search({ query, sort }).ids);
    const names = new Map(files.summaries(ids).map((file) => [file.id, file.name]));
    return ids.map((id) => names.get(id) ?? '?');
  };

  beforeEach(() => {
    db = openDatabase(':memory:');
    files = new FilesRepository(db);
    search = new SearchService(db);
    rootId = new RootsRepository(db).insert('/films', 'films', 0).id;
  });

  afterEach(() => {
    db.close();
  });

  it('lists every file for an empty search, by name', () => {
    add('b.mkv');
    add('A.mkv');
    add('c/C.mkv');

    expect(find('')).toEqual(['A.mkv', 'b.mkv', 'C.mkv']);
  });

  it('finds words in the name or the folder, in any order, whatever the punctuation between', () => {
    add('Halvorsen, Nora/Glass.City.1986.Final.Cut.mkv');
    add('Halvorsen, Nora/Iron Tide (1984).mkv');
    add('Glass (1998).mkv');

    expect(find('city glass')).toEqual(['Glass.City.1986.Final.Cut.mkv']);
    expect(find('nora')).toEqual(['Glass.City.1986.Final.Cut.mkv', 'Iron Tide (1984).mkv']);
    expect(find('nora 1984')).toEqual(['Iron Tide (1984).mkv']);
  });

  it('ignores case and accents', () => {
    add('Lefèvre/Le Voyage à Lyon (1967).avi');

    expect(find('LEFEVRE')).toEqual(['Le Voyage à Lyon (1967).avi']);
    expect(find('voyage a lyon')).toEqual(['Le Voyage à Lyon (1967).avi']);
  });

  it('finds a quoted phrase as typed only', () => {
    add('The Tall, the Quiet and the Bold (1966).mkv');
    add('The Quiet and the Bright (1952).mkv');

    expect(find('"quiet and the bold"')).toEqual(['The Tall, the Quiet and the Bold (1966).mkv']);
    expect(find('"bold quiet"')).toEqual([]);
  });

  it('finds text of one or two characters too', () => {
    add('On (2009).mkv');
    add('Cold Harbor (1996).mkv');
    add('100% North.mkv');

    expect(find('on')).toEqual(['On (2009).mkv']);
    expect(find('%')).toEqual(['100% North.mkv']);
    expect(find('_')).toEqual([]);
  });

  it('takes search syntax characters as text', () => {
    add('Who\'s There, Now "1972" [1080p].mkv');

    expect(find('[1080p]')).toHaveLength(1);
    expect(find("who's")).toHaveLength(1);
    expect(find('now* OR NEAR(')).toEqual([]);
    expect(find('AND')).toEqual([]);
  });

  it('excludes what a minus leads', () => {
    add('Cold Harbor (1996).mkv');
    add('Cold Harbor (1996) sample.mkv');
    add('x.mkv');

    expect(find('harbor -sample')).toEqual(['Cold Harbor (1996).mkv']);
    expect(find('-harbor')).toEqual(['x.mkv']);
    expect(find('-x')).toEqual(['Cold Harbor (1996) sample.mkv', 'Cold Harbor (1996).mkv']);
  });

  it('filters on what is: asks', () => {
    add('present.mkv');
    files.setMissing(add('missing.mkv'), 1);
    add('unreadable.mkv', { content: null });
    add('copy 1.mkv', { content: 'same' });
    add('copy 2.mkv', { content: 'same' });
    files.setMissing(add('copy 3.mkv', { content: 'same' }), 1);

    expect(find('is:missing')).toEqual(['copy 3.mkv', 'missing.mkv']);
    expect(find('is:unreadable')).toEqual(['unreadable.mkv']);
    expect(find('is:duplicate')).toEqual(['copy 1.mkv', 'copy 2.mkv']);
    expect(find('is:present copy')).toEqual(['copy 1.mkv', 'copy 2.mkv']);
    expect(find('-is:missing -copy')).toEqual(['present.mkv', 'unreadable.mkv']);
  });

  it('does not take files of different sizes for copies', () => {
    add('a.mkv', { content: 'same', size: 1 });
    add('b.mkv', { content: 'same', size: 2 });

    expect(find('is:duplicate')).toEqual([]);
  });

  it('sorts by name, folder, date or size, either way', () => {
    add('z/a.mkv', { size: 3, mtimeMs: 2 });
    add('y/b.mkv', { size: 1, mtimeMs: 3 });
    add('c.mkv', { size: 2, mtimeMs: 1 });

    expect(find('', { field: 'name', direction: 'desc' })).toEqual(['c.mkv', 'b.mkv', 'a.mkv']);
    expect(find('', { field: 'folder', direction: 'asc' })).toEqual(['c.mkv', 'b.mkv', 'a.mkv']);
    expect(find('', { field: 'modified', direction: 'asc' })).toEqual(['c.mkv', 'a.mkv', 'b.mkv']);
    expect(find('', { field: 'size', direction: 'desc' })).toEqual(['a.mkv', 'c.mkv', 'b.mkv']);
  });

  it('follows a file that was renamed', () => {
    const id = add('old name.mkv');
    files.relocate(id, rootId, { relPath: 'new/name.mkv', size: 1000, mtimeMs: 0, fileId: null });

    expect(find('old')).toEqual([]);
    expect(find('new name')).toEqual(['name.mkv']);
  });
});
