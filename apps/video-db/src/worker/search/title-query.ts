import { foldText } from '../text/fold';
import { splitQuery } from './query';

/** What `is:` can ask of a film. */
export const TITLE_FILTERS = [
  'proposed',
  'confirmed',
  'seen',
  'unseen',
  'rated',
  'missing',
  'nofile',
  'lookedup',
  'unmatched',
  'new',
] as const;
export type TitleFilter = (typeof TITLE_FILTERS)[number];

/** The columns of the search text of a film (`title_text`). */
export type TitleField = 'names' | 'directors' | 'actors' | 'characters';

const FIELDS: ReadonlyMap<string, TitleField> = new Map([
  ['title', 'names'],
  ['director', 'directors'],
  ['by', 'directors'],
  ['actor', 'actors'],
  ['cast', 'actors'],
  ['with', 'actors'],
  ['character', 'characters'],
  ['role', 'characters'],
  ['as', 'characters'],
]);

export type TitleTerm =
  /** Text found anywhere: in a name, a credit, or the name or folder of a file. */
  | {
      readonly kind: 'text';
      /** As typed, for file names. */
      readonly text: string;
      /** As the catalogue compares names; empty when the text holds no letter or digit. */
      readonly folded: string;
      readonly negated: boolean;
    }
  | {
      readonly kind: 'field';
      readonly field: TitleField;
      readonly folded: string;
      readonly negated: boolean;
    }
  | { readonly kind: 'year'; readonly from: number; readonly to: number; readonly negated: boolean }
  | { readonly kind: 'rating'; readonly min: number; readonly negated: boolean }
  | { readonly kind: 'is'; readonly filter: TitleFilter; readonly negated: boolean };

/**
 * Splits what was typed in the search field of the films into terms that must all hold:
 *
 * - words: each must be in a title, in the name of a director or of an actor, in a character, or in
 *   the name or the folder of a file of the film; a year alone finds the films of that year too;
 * - `"…"`: the words in that order;
 * - `title:`, `director:` (or `by:`), `actor:` (`cast:`, `with:`), `character:` (`role:`, `as:`):
 *   the text in that place only, `director:"martin vance"`;
 * - `year:1988`, `year:1980-1989`, `rating:4` (4 or more);
 * - `is:proposed`, `is:confirmed`, `is:seen`, `is:unseen`, `is:rated`, `is:missing`, `is:nofile`,
 *   `is:lookedup` (found on TMDb), `is:unmatched` (left to look up by hand by a lookup of many
 *   films), `is:new` (added, or given a file, by the last scan that found new files);
 * - a leading `-` excludes.
 *
 * Nothing typed is ever an error: what is not understood is text to look for.
 */
export function parseTitleQuery(query: string): TitleTerm[] {
  const terms: TitleTerm[] = [];
  for (const { body, negated } of splitQuery(query)) {
    const [, prefix = '', value = ''] = /^([a-z]+):(.+)$/i.exec(body) ?? [];
    const term = fieldTerm(prefix.toLowerCase(), value.replaceAll('"', ''), negated);
    if (term !== null) {
      terms.push(term);
      continue;
    }
    const text = body.replaceAll('"', '');
    if (text !== '') {
      terms.push({ kind: 'text', text, folded: foldText(text), negated });
    }
  }
  return terms;
}

function fieldTerm(prefix: string, value: string, negated: boolean): TitleTerm | null {
  const field = FIELDS.get(prefix);
  if (field !== undefined) {
    const folded = foldText(value);
    return folded === '' ? null : { kind: 'field', field, folded, negated };
  }
  if (prefix === 'is') {
    const filter = TITLE_FILTERS.find((name) => name === value.toLowerCase());
    return filter === undefined ? null : { kind: 'is', filter, negated };
  }
  if (prefix === 'year') {
    const [, from, to = from] = /^(\d{4})(?:(?:-|\.\.)(\d{4}))?$/.exec(value) ?? [];
    const years = [Number(from), Number(to)];
    return from === undefined
      ? null
      : { kind: 'year', from: Math.min(...years), to: Math.max(...years), negated };
  }
  if (prefix === 'rating' && /^[1-5]$/.test(value)) {
    return { kind: 'rating', min: Number(value), negated };
  }
  return null;
}

/** The folded words that a film may be found by elsewhere than in its names. */
export function searchWords(query: string): string[] {
  return parseTitleQuery(query).flatMap((term) => {
    const cast = term.kind === 'field' && (term.field === 'actors' || term.field === 'characters');
    return (term.kind === 'text' || cast) && !term.negated && term.folded !== ''
      ? [term.folded]
      : [];
  });
}
