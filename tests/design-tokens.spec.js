// @ts-check
// DESIGN.md's front matter against the kit's tokens, packages/ui/src/tokens.css: the blocks
// scripts/design-tokens.ts writes are current, and the hand-written rest names only what exists.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { blocks, declarations, designMarkdown } from '../scripts/design-tokens.ts';

/** @param {string} file Path from the repository root. */
const read = (file) =>
  readFileSync(new URL(`../${file}`, import.meta.url), 'utf8').replaceAll('\r\n', '\n');

const TOKENS = read('packages/ui/src/tokens.css');
const DESIGN = read('DESIGN.md');

/** The keys under each top-level key of DESIGN.md's front matter. */
function frontMatterKeys() {
  const lines = DESIGN.split('\n');
  /** @type {Map<string, Set<string>>} */
  const keys = new Map();
  let group = '';
  for (const line of lines.slice(1, lines.indexOf('---', 1))) {
    const top = /^([a-z]+):/.exec(line);
    if (top) {
      keys.set((group = top[1] ?? ''), new Set());
    }
    const [, key] = /^ {2}([a-z0-9-]+):/.exec(line) ?? [];
    if (key) {
      keys.get(group)?.add(key);
    }
  }
  return keys;
}

test("DESIGN.md's colors and radii are tokens.css's: run pnpm design-tokens", () => {
  const expected = designMarkdown(DESIGN, TOKENS).split('\n');
  const stale = DESIGN.split('\n').flatMap((line, index) =>
    line === expected[index] ? [] : [`line ${index + 1}: ${line} -> ${expected[index]}`],
  );
  assert.deepEqual(stale, [], 'DESIGN.md is stale: run pnpm design-tokens');
});

test("each token reference in DESIGN.md's front matter names a key it holds", () => {
  const keys = frontMatterKeys();
  const references = [...DESIGN.matchAll(/\{(colors|rounded|typography)\.([a-z0-9-]+)\}/g)];
  assert.ok(references.length > 0, 'DESIGN.md holds no token reference');
  for (const [reference, group = '', key = ''] of references) {
    assert.ok(keys.get(group)?.has(key), `${reference} is not in DESIGN.md's front matter`);
  }
});

test("each font of DESIGN.md is the kit's --font or --font-mono", () => {
  const tokens = declarations(TOKENS);
  const fonts = [tokens.get('font'), tokens.get('font-mono')];
  const families = [...DESIGN.matchAll(/^ +fontFamily: (["'])(.*)\1$/gm)].map(
    ([, , family]) => family,
  );
  assert.ok(families.length > 0, 'DESIGN.md names no font');
  for (const family of families) {
    assert.ok(fonts.includes(family), `${family} is not a kit font`);
  }
});

test('a tint is written as its base color with the mix as alpha', () => {
  const sheet = `:root {
    --base: light-dark(#102030, #A0B0C0);
    --tint: light-dark(
      color-mix(in srgb, var(--base) 10%, transparent),
      color-mix(in srgb, var(--base) 28%, transparent)
    );
    --radius-s: 6px;
  }`;
  assert.deepEqual(blocks(sheet).get('colors')?.slice(1), [
    "  base-light: '#102030'",
    "  base-dark: '#a0b0c0'",
    "  tint-light: 'rgb(16 32 48 / 10%)'",
    "  tint-dark: 'rgb(160 176 192 / 28%)'",
  ]);
});

test('a color DESIGN.md cannot hold stops the script instead of being left out', () => {
  const sheet = ':root { --odd: light-dark(oklch(60% 0.2 0), #000000); --radius-s: 6px; }';
  assert.throws(() => blocks(sheet), /--odd: DESIGN\.md cannot hold oklch/);
});

test('handles CRLF line endings in DESIGN.md without failing front-matter detection', () => {
  const crlf = DESIGN.replaceAll('\n', '\r\n');
  assert.equal(designMarkdown(crlf, TOKENS), DESIGN);
});
