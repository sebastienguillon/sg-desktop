/** What `is:` can ask of a file. */
export const FILE_FILTERS = ['missing', 'present', 'duplicate', 'unreadable', 'nofilm'] as const;
export type FileFilter = (typeof FILE_FILTERS)[number];

export type QueryTerm =
  /** Text that the name or the folder of a file holds. */
  | { readonly kind: 'text'; readonly text: string; readonly negated: boolean }
  | { readonly kind: 'is'; readonly filter: FileFilter; readonly negated: boolean };

/** One word of a search, or several in quotes, and whether a minus leads it. */
export interface QueryToken {
  /** As typed, quotes included: `director:"martin vance"`. */
  readonly body: string;
  readonly negated: boolean;
}

/**
 * Splits what was typed in a search field at its spaces, keeping together what is in quotes
 * (closed or not): `-"the making of"`, `actor:"claire bennett"`.
 */
export function splitQuery(query: string): QueryToken[] {
  // A quoted run, or a run without spaces that may hold quoted parts.
  return Array.from(query.replaceAll('\0', '').matchAll(/(?:[^\s"]+|"[^"]*"?)+/g), ([token]) => {
    const negated = token.length > 1 && token.startsWith('-');
    return { body: negated ? token.slice(1) : token, negated };
  });
}

/**
 * Splits what was typed in the search field of the files into terms that must all hold:
 *
 * - words: each must be in the name or the folder (`glass city` finds `Glass.City.1986.mkv`);
 * - `"…"`: the words in that order, as typed;
 * - `is:missing`, `is:present`, `is:duplicate`, `is:unreadable`, `is:nofilm`;
 * - a leading `-` excludes: `-sample`, `-is:missing`.
 *
 * Nothing typed is ever an error: what is not understood is text to look for.
 */
export function parseQuery(query: string): QueryTerm[] {
  const terms: QueryTerm[] = [];
  for (const { body, negated } of splitQuery(query)) {
    const filter = /^is:(.+)$/i.exec(body)?.[1]?.toLowerCase();
    const known = FILE_FILTERS.find((name) => name === filter);
    if (known !== undefined) {
      terms.push({ kind: 'is', filter: known, negated });
      continue;
    }
    const text = body.replaceAll('"', '');
    if (text !== '') {
      terms.push({ kind: 'text', text, negated });
    }
  }
  return terms;
}
