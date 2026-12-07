// @ts-check
// The kit's color tokens, packages/ui/src/tokens.css: the contrast its house rule promises, and the
// gallery showing each of them.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

/** @param {string} file Path from the repository root. */
const read = (file) => readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');

const TOKENS = read('packages/ui/src/tokens.css');

/** WCAG AA for normal text. */
const AA = 4.5;

/** WCAG AA for the parts of a control, such as a focus ring. */
const NON_TEXT = 3;

/**
 * The house rule, written in tokens.css: these text colors meet AA on these backgrounds, in both
 * schemes.
 */
const PAIRS = [
  ...['--text', '--text-muted', '--danger', '--warning', '--success'].flatMap((text) =>
    ['--bg', '--surface', '--chrome-bg'].map((background) => [text, background]),
  ),
  ['--accent', '--bg'],
  ['--accent', '--surface'],
  ['--accent-text', '--accent-fill'],
  ['--accent-text', '--accent-fill-hover'],
  ['--selection-text', '--selection-bg'],
  ['--text', '--selection-bg'],
];

/** Non-text UI parts meet 3:1 (WCAG 1.4.11) on every background they sit on, in both schemes. */
const NON_TEXT_PAIRS = [
  ...['--bg', '--surface', '--chrome-bg', '--field-bg', '--selection-bg'].map((background) => [
    '--focus-ring',
    background,
  ]),
  ...['--bg', '--surface', '--chrome-bg', '--field-bg'].map((background) => [
    '--border-strong',
    background,
  ]),
  ...['--bg', '--surface', '--chrome-bg', '--tile-bg'].map((background) => [
    '--accent-fill',
    background,
  ]),
];

/** The light and the dark value of each token written `light-dark(#rrggbb, #rrggbb)`. */
function hexTokens() {
  /** @type {Map<string, { light: string; dark: string }>} */
  const tokens = new Map();
  const pattern = /(--[a-z0-9-]+):\s*light-dark\(\s*(#[0-9a-f]{6})\s*,\s*(#[0-9a-f]{6})\s*\)/gi;
  for (const [, name = '', light = '', dark = ''] of TOKENS.matchAll(pattern)) {
    tokens.set(name, { light: light.toLowerCase(), dark: dark.toLowerCase() });
  }
  return tokens;
}

/**
 * WCAG relative luminance of a `#rrggbb` color.
 * @param {string} hex
 */
function luminance(hex) {
  const [r = 0, g = 0, b = 0] = [1, 3, 5].map((start) => {
    const channel = Number.parseInt(hex.slice(start, start + 2), 16) / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/**
 * WCAG contrast ratio of two `#rrggbb` colors.
 * @param {string} first
 * @param {string} second
 */
function contrast(first, second) {
  const [lighter, darker] = [luminance(first), luminance(second)].sort((a, b) => b - a);
  return ((lighter ?? 0) + 0.05) / ((darker ?? 0) + 0.05);
}

/**
 * Fails for the first pair below `minimum` in either scheme.
 * @param {string[][]} pairs Foreground and background token names.
 * @param {number} minimum
 */
function assertContrast(pairs, minimum) {
  const tokens = hexTokens();
  for (const scheme of /** @type {const} */ (['light', 'dark'])) {
    for (const [text = '', background = ''] of pairs) {
      const foreground = tokens.get(text)?.[scheme];
      const back = tokens.get(background)?.[scheme];
      assert.ok(foreground && back, `${text} or ${background} is not a light-dark() hex pair`);
      const ratio = contrast(foreground, back);
      assert.ok(ratio >= minimum, `${text} on ${background}, ${scheme}: ${ratio.toFixed(2)}:1`);
    }
  }
}

test('text colors meet WCAG AA on the backgrounds the house rule names, in both schemes', () => {
  assertContrast(PAIRS, AA);
});

test('non-text UI parts meet 3:1 on every background they sit on, in both schemes', () => {
  assertContrast(NON_TEXT_PAIRS, NON_TEXT);
});

test('the gallery shows every color token', () => {
  const demo = read('apps/gallery/src/app/colors-demo/colors-demo.ts');
  const names = [...TOKENS.matchAll(/(--[a-z0-9-]+):\s*light-dark\(/g)].map(([, name]) => name);
  assert.ok(names.length > 0, 'tokens.css holds no light-dark() token');
  for (const name of names) {
    assert.ok(demo.includes(`'${name}'`), `${name} is missing from the gallery's colors demo`);
  }
});
