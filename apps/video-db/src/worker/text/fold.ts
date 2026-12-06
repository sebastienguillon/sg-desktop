/** Letters that Unicode does not decompose into a base letter and an accent. */
const LETTERS: Readonly<Record<string, string>> = {
  ß: 'ss',
  æ: 'ae',
  œ: 'oe',
  ø: 'o',
  đ: 'd',
  ł: 'l',
  ð: 'd',
  þ: 'th',
};

/**
 * Text as the catalogue compares it: lower case, without accents or apostrophes, `&` as `and`, and
 * anything that is neither a letter nor a digit as one space. `L'Année des lanternes` and
 * `l annee.des.lanternes` both hold `annee des lanternes`; `Mercer's` and `Mercers` are the same.
 *
 * Names are stored folded next to what was typed, and what is searched for is folded the same way.
 */
export function foldText(text: string): string {
  return text
    .normalize('NFKD')
    .replaceAll(/\p{M}+/gu, '')
    .toLowerCase()
    .replaceAll(/[ßæœøđłðþ]/g, (letter) => LETTERS[letter] ?? letter)
    .replaceAll(/['’‘`´]/g, '')
    .replaceAll('&', ' and ')
    .replaceAll(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

/**
 * What two spellings of one name share: its letters and digits alone. `Fleurs.d.hiver` and
 * `Fleurs d'hiver` have the same key, which `foldText` cannot tell (`d hiver`, `dhiver`).
 */
export function nameKey(text: string): string {
  return foldText(text).replaceAll(' ', '');
}
