import { describe, expect, it } from 'vitest';
import { MAX_TAG_MARK_RUN } from './tag-names';
import {
  DEFAULT_TAG_TYPES,
  describeTagTypeNameProblem,
  isTagTypeIcon,
  MAX_TAG_TYPE_NAME_LENGTH,
  normalizeTagTypeName,
  parseDateQueryItem,
  parseDateTag,
  RESERVED_TAG_TYPE_KEYS,
  TAG_TYPE_ICONS,
  tagTypeFold,
  tagTypeKey,
  typedTagTerm,
} from './tag-types';

describe('normalizeTagTypeName', () => {
  it('accepts letters, digits, hyphens and underscores, trimmed and normalized to NFC', () => {
    expect(normalizeTagTypeName('  Person  ')).toEqual({ ok: true, name: 'Person' });
    expect(normalizeTagTypeName('camera-model_2')).toEqual({ ok: true, name: 'camera-model_2' });
    expect(normalizeTagTypeName('E\u0301ve\u0301nement')).toEqual({ ok: true, name: 'Événement' });
    expect(normalizeTagTypeName('場所')).toEqual({ ok: true, name: '場所' });
    expect(normalizeTagTypeName('x'.repeat(MAX_TAG_TYPE_NAME_LENGTH))).toEqual({
      ok: true,
      name: 'x'.repeat(MAX_TAG_TYPE_NAME_LENGTH),
    });
  });

  it('refuses empty, too long, combining-mark runs, disallowed characters and reserved keys', () => {
    expect(normalizeTagTypeName('')).toEqual({ ok: false, problem: 'empty' });
    expect(normalizeTagTypeName('   \t\n ')).toEqual({ ok: false, problem: 'empty' });
    expect(normalizeTagTypeName('x'.repeat(MAX_TAG_TYPE_NAME_LENGTH + 1))).toEqual({
      ok: false,
      problem: 'tooLong',
    });
    expect(normalizeTagTypeName(`e${'\u0301'.repeat(MAX_TAG_MARK_RUN + 1)}`)).toEqual({
      ok: false,
      problem: 'marks',
    });
    for (const bad of [
      'two words',
      '-leading',
      '_leading',
      'a:b',
      'a,b',
      'a"b',
      '=date',
      'a/b',
      'a\u200Bb',
      'a\u0007b',
    ]) {
      expect(normalizeTagTypeName(bad), bad).toEqual({ ok: false, problem: 'characters' });
    }
    for (const reserved of [...RESERVED_TAG_TYPE_KEYS, 'TAG', 'Type', 'TÁG', 'HAS']) {
      expect(normalizeTagTypeName(reserved), reserved).toEqual({
        ok: false,
        problem: 'reserved',
      });
    }
  });

  it('computes case-folded key and accent-folded search key, and validates curated icons', () => {
    expect(tagTypeKey('Événement')).toBe('événement');
    expect(tagTypeFold('Événement')).toBe('evenement');
    for (const type of DEFAULT_TAG_TYPES) {
      expect(normalizeTagTypeName(type.name)).toEqual({ ok: true, name: type.name });
      expect(isTagTypeIcon(type.icon)).toBe(true);
    }
    for (const icon of TAG_TYPE_ICONS) {
      expect(isTagTypeIcon(icon)).toBe(true);
    }
    expect(isTagTypeIcon('unknown-icon')).toBe(false);
    expect(isTagTypeIcon(null)).toBe(false);
    expect(describeTagTypeNameProblem('reserved')).toBe(
      'This name is reserved for the search syntax.',
    );
    expect(typedTagTerm('date', '2000')).toBe('date:2000');
    expect(typedTagTerm('date', '2000', true)).toBe('date:=2000');
    expect(typedTagTerm('place', 'New York')).toBe('place:"New York"');
    expect(typedTagTerm('place', 'New York', true)).toBe('place:"=New York"');
  });
});

describe('parseDateTag', () => {
  it('parses YYYY, YYYY-MM and YYYY-MM-DD into closed YYYYMMDD intervals', () => {
    expect(parseDateTag('2000')).toEqual({
      start: 20000101,
      end: 20001231,
      precision: 'year',
    });
    expect(parseDateTag('2000-01')).toEqual({
      start: 20000101,
      end: 20000131,
      precision: 'month',
    });
    expect(parseDateTag('2000-02')).toEqual({
      start: 20000201,
      end: 20000229,
      precision: 'month',
    });
    expect(parseDateTag('2001-02')).toEqual({
      start: 20010201,
      end: 20010228,
      precision: 'month',
    });
    expect(parseDateTag('1900-02')).toEqual({
      start: 19000201,
      end: 19000228,
      precision: 'month',
    });
    expect(parseDateTag('2000-12-31')).toEqual({
      start: 20001231,
      end: 20001231,
      precision: 'day',
    });
    expect(parseDateTag('2024-02-29')).toEqual({
      start: 20240229,
      end: 20240229,
      precision: 'day',
    });
    expect(parseDateTag('0001-01-01')).toEqual({
      start: 10101,
      end: 10101,
      precision: 'day',
    });
  });

  it('rejects invalid calendar dates, unpadded parts and non-date strings', () => {
    for (const invalid of [
      '',
      '0000',
      '20',
      '20000',
      '2000-1',
      '2000-01-5',
      '2000-00',
      '2000-13',
      '2000-01-00',
      '2000-04-31',
      '2001-02-29',
      '1900-02-29',
      '2000/01/01',
      ' 2000',
      '2000\u200B',
      'Summer 2000',
    ]) {
      expect(parseDateTag(invalid), invalid).toBeNull();
    }
  });
});

describe('parseDateQueryItem', () => {
  it('parses single dates, exact dates, bounded ranges and comparisons', () => {
    expect(parseDateQueryItem('2000')).toEqual({
      kind: 'range',
      min: 20000101,
      max: 20001231,
    });
    expect(parseDateQueryItem('2000-01')).toEqual({
      kind: 'range',
      min: 20000101,
      max: 20000131,
    });
    expect(parseDateQueryItem('2000-12-31')).toEqual({
      kind: 'range',
      min: 20001231,
      max: 20001231,
    });
    expect(parseDateQueryItem('=2000')).toEqual({
      kind: 'exact',
      start: 20000101,
      end: 20001231,
    });
    expect(parseDateQueryItem('=2000-01')).toEqual({
      kind: 'exact',
      start: 20000101,
      end: 20000131,
    });
    expect(parseDateQueryItem('2000..2005')).toEqual({
      kind: 'range',
      min: 20000101,
      max: 20051231,
    });
    expect(parseDateQueryItem('2000-06..2001-03')).toEqual({
      kind: 'range',
      min: 20000601,
      max: 20010331,
    });
    expect(parseDateQueryItem('>=2000')).toEqual({ kind: 'range', min: 20000101, max: null });
    expect(parseDateQueryItem('>2000')).toEqual({ kind: 'range', min: 20001232, max: null });
    expect(parseDateQueryItem('<=2000-06')).toEqual({ kind: 'range', min: null, max: 20000630 });
    expect(parseDateQueryItem('<2000-06')).toEqual({ kind: 'range', min: null, max: 20000600 });
  });

  it('ignores incomplete or invalid date items while typing', () => {
    for (const incomplete of [
      '',
      '=',
      '=20',
      '20',
      '2000-',
      '2000-13',
      '2000..',
      '..2000',
      '2000..20',
      '2000..2005..2010',
      '>',
      '>=20',
      '<=2001-02-29',
      'summer',
    ]) {
      expect(parseDateQueryItem(incomplete), incomplete).toBeNull();
    }
  });
});
