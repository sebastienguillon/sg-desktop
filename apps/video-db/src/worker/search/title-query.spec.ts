import { describe, expect, it } from 'vitest';
import { parseTitleQuery, searchWords } from './title-query';

describe('parseTitleQuery', () => {
  it('takes each word as text to find anywhere, folded for names and as typed for files', () => {
    expect(parseTitleQuery("  Lanternes  L'Année ")).toEqual([
      { kind: 'text', text: 'Lanternes', folded: 'lanternes', negated: false },
      { kind: 'text', text: "L'Année", folded: 'lannee', negated: false },
    ]);
    expect(parseTitleQuery('"glass city" -sample')).toEqual([
      { kind: 'text', text: 'glass city', folded: 'glass city', negated: false },
      { kind: 'text', text: 'sample', folded: 'sample', negated: true },
    ]);
  });

  it('looks in one place for what a field name leads', () => {
    expect(parseTitleQuery('title:harbor director:"Nora Halvorsen" by:halvorsen')).toEqual([
      { kind: 'field', field: 'names', folded: 'harbor', negated: false },
      { kind: 'field', field: 'directors', folded: 'nora halvorsen', negated: false },
      { kind: 'field', field: 'directors', folded: 'halvorsen', negated: false },
    ]);
    expect(
      parseTitleQuery('ACTOR:bennett cast:x with:y -character:"Clara Moss" role:a as:b'),
    ).toEqual([
      { kind: 'field', field: 'actors', folded: 'bennett', negated: false },
      { kind: 'field', field: 'actors', folded: 'x', negated: false },
      { kind: 'field', field: 'actors', folded: 'y', negated: false },
      { kind: 'field', field: 'characters', folded: 'clara moss', negated: true },
      { kind: 'field', field: 'characters', folded: 'a', negated: false },
      { kind: 'field', field: 'characters', folded: 'b', negated: false },
    ]);
  });

  it('reads a year, a span of years and a least rating', () => {
    expect(parseTitleQuery('year:1977 year:1970-1979 year:1989..1980 -year:2001 rating:4')).toEqual(
      [
        { kind: 'year', from: 1977, to: 1977, negated: false },
        { kind: 'year', from: 1970, to: 1979, negated: false },
        { kind: 'year', from: 1980, to: 1989, negated: false },
        { kind: 'year', from: 2001, to: 2001, negated: true },
        { kind: 'rating', min: 4, negated: false },
      ],
    );
  });

  it('reads is: filters', () => {
    expect(parseTitleQuery('is:proposed IS:Seen -is:missing').map((term) => term.kind)).toEqual([
      'is',
      'is',
      'is',
    ]);
  });

  it('takes what it does not understand as text to find', () => {
    expect(
      parseTitleQuery('is:nonsense year:77 rating:9 director: genre:western 2001:odyssey').map(
        (term) => (term.kind === 'text' ? term.text : term.kind),
      ),
    ).toEqual(['is:nonsense', 'year:77', 'rating:9', 'director:', 'genre:western', '2001:odyssey']);
    expect(parseTitleQuery('director:!!!')).toEqual([
      { kind: 'text', text: 'director:!!!', folded: 'director', negated: false },
    ]);
    expect(parseTitleQuery('')).toEqual([]);
  });
});

describe('searchWords', () => {
  it('lists the words that the cast of a film may be found by', () => {
    expect(
      searchWords('Bennett -vance actor:"Claire B" character:clara director:vance year:1988 !!'),
    ).toEqual(['bennett', 'claire b', 'clara']);
  });
});
