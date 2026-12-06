import type { ScanCounts } from '@shared/model';
import { NO_COUNTS } from '@shared/model';
import { countsWords, plural, progressWords } from './scan-words';

describe('scan words', () => {
  const counts = (changes: Partial<ScanCounts>): ScanCounts => ({ ...NO_COUNTS, ...changes });

  it('counts with the right noun', () => {
    expect(plural(0, 'file')).toBe('0 files');
    expect(plural(1, 'file')).toBe('1 file');
    expect(plural(1234, 'file')).toBe('1,234 files');
    expect(plural(2, 'copy', 'copies')).toBe('2 copies');
  });

  it('says what a scan is doing', () => {
    expect(progressWords({ rootId: 1, phase: 'listing', done: 0, total: 0 })).toBe(
      'Listing files…',
    );
    expect(progressWords({ rootId: 1, phase: 'reading', done: 0, total: 1500 })).toBe(
      'Reading file 1 of 1,500…',
    );
    expect(progressWords({ rootId: 1, phase: 'reading', done: 1499, total: 1500 })).toBe(
      'Reading file 1,500 of 1,500…',
    );
    expect(progressWords({ rootId: 1, phase: 'saving', done: 0, total: 0 })).toBe('Finishing…');
  });

  it('names each kind of change a scan found, the changes first', () => {
    expect(
      countsWords(
        counts({
          found: 500,
          added: 12,
          duplicates: 2,
          moved: 3,
          changed: 1,
          returned: 4,
          missing: 5,
          unreadable: 6,
          unchanged: 1719,
        }),
      ),
    ).toEqual([
      '12 new (2 copies)',
      '3 renamed or moved',
      '1 changed',
      '4 back',
      '5 missing',
      '6 unreadable',
      '1,719 unchanged',
    ]);
  });

  it('leaves out what did not happen', () => {
    expect(countsWords(counts({ found: 2, added: 2 }))).toEqual(['2 new']);
    expect(countsWords(counts({ found: 3, unchanged: 3 }))).toEqual(['3 unchanged']);
    expect(countsWords(NO_COUNTS)).toEqual([]);
  });
});
