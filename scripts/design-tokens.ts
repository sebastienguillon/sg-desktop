// Writes the `colors` and `rounded` blocks of DESIGN.md's front matter from the kit's tokens,
// packages/ui/src/tokens.css. The format's color map is flat, so each color gets two keys,
// `<name>-light` and `<name>-dark`. Run `pnpm design-tokens` after changing tokens.css:
// tests/design-tokens.spec.js fails while DESIGN.md is stale.
import { readFileSync, writeFileSync } from 'node:fs';

const TOKENS = new URL('../packages/ui/src/tokens.css', import.meta.url);
const DESIGN = new URL('../DESIGN.md', import.meta.url);

const NOTE = '  # Written from packages/ui/src/tokens.css by `pnpm design-tokens`: do not edit.';

type Scheme = 'light' | 'dark';

/** The declarations of the sheet's `:root` rule, in order: each name without `--`, and its value. */
export function declarations(css: string): Map<string, string> {
  const body = /:root\s*\{([^}]*)\}/.exec(css.replace(/\/\*[\s\S]*?\*\//g, ''))?.[1];
  if (body === undefined) {
    throw new Error('tokens.css has no :root rule');
  }
  const result = new Map<string, string>();
  for (const declaration of body.split(';')) {
    const [, name, value] = /^\s*--([a-z0-9-]+)\s*:\s*([\s\S]*\S)\s*$/.exec(declaration) ?? [];
    if (name !== undefined && name !== '' && value !== undefined && value !== '') {
      result.set(name, value.replace(/\s+/g, ' ').replace(/\( /g, '(').replace(/ \)/g, ')'));
    }
  }
  return result;
}

/** The arguments of `name(...)` when `value` is exactly that call, split at its own commas. */
function callArguments(value: string, name: string): string[] | undefined {
  if (!value.startsWith(`${name}(`) || !value.endsWith(')')) {
    return undefined;
  }
  const result: string[] = [];
  let depth = 0;
  let start = name.length + 1;
  for (let index = start; index < value.length - 1; index += 1) {
    const character = value[index];
    if (character === '(') {
      depth += 1;
    } else if (character === ')') {
      depth -= 1;
    } else if (character === ',' && depth === 0) {
      result.push(value.slice(start, index).trim());
      start = index + 1;
    }
    if (depth < 0) {
      return undefined;
    }
  }
  result.push(value.slice(start, -1).trim());
  return result;
}

/** A color token's value in one scheme, as DESIGN.md writes it: a hex, or `rgb()` with alpha. */
function color(tokens: Map<string, string>, name: string, scheme: Scheme): string {
  const [light, dark, ...rest] = callArguments(tokens.get(name) ?? '', 'light-dark') ?? [];
  const value = scheme === 'light' ? light : dark;
  if (value === undefined || value === '' || rest.length > 0) {
    throw new Error(`--${name} is not a light-dark() color`);
  }
  if (/^#[0-9a-f]{6}$/i.test(value)) {
    return value.toLowerCase();
  }
  // A tint of another token: the same color, with the mix's share as its alpha.
  const [, base, share] =
    /^color-mix\(in srgb, var\(--([a-z0-9-]+)\) (\d+)%, transparent\)$/.exec(value) ?? [];
  if (base !== undefined && base !== '' && share !== undefined && share !== '') {
    const hex = color(tokens, base, scheme);
    const channels = [1, 3, 5].map((start) => Number.parseInt(hex.slice(start, start + 2), 16));
    if (channels.some(Number.isNaN)) {
      throw new Error(`--${name} mixes --${base}, which is not a hex color`);
    }
    return `rgb(${channels.join(' ')} / ${share}%)`;
  }
  throw new Error(
    `--${name}: DESIGN.md cannot hold ${value}; add its form to scripts/design-tokens.ts`,
  );
}

/** The generated blocks, by front-matter key. */
export function blocks(css: string): Map<string, string[]> {
  const tokens = declarations(css);
  const colors = [...tokens]
    .filter(([, value]) => value.startsWith('light-dark('))
    .flatMap(([name]) =>
      (['light', 'dark'] as const).map(
        (scheme) => `  ${name}-${scheme}: '${color(tokens, name, scheme)}'`,
      ),
    );
  const rounded = [...tokens]
    .filter(([name]) => name.startsWith('radius-'))
    .map(([name, value]) => `  ${name.slice('radius-'.length)}: '${value}'`);
  if (colors.length === 0 || rounded.length === 0) {
    throw new Error('tokens.css holds no colors or radii');
  }
  return new Map([
    ['colors', [NOTE, ...colors]],
    ['rounded', [NOTE, ...rounded]],
  ]);
}

/** DESIGN.md with its generated blocks rewritten from `css`; the rest of the file is kept. */
export function designMarkdown(design: string, css: string): string {
  const lines = design.replaceAll('\r\n', '\n').split('\n');
  for (const [key, block] of blocks(css)) {
    const end = lines.indexOf('---', 1);
    if (lines[0] !== '---' || end < 0) {
      throw new Error('DESIGN.md has no front matter');
    }
    const start = lines.indexOf(`${key}:`);
    if (start < 0 || start > end) {
      throw new Error(`DESIGN.md's front matter has no ${key}: key`);
    }
    // The block is every indented line under its key.
    let stop = start + 1;
    while (stop < end && /^\s+\S/.test(lines[stop] ?? '')) {
      stop += 1;
    }
    lines.splice(start + 1, stop - start - 1, ...block);
  }
  return lines.join('\n');
}

if (import.meta.main) {
  const design = readFileSync(DESIGN, 'utf8');
  const updated = designMarkdown(design, readFileSync(TOKENS, 'utf8'));
  if (updated === design) {
    console.log('DESIGN.md is up to date.');
  } else {
    writeFileSync(DESIGN, updated);
    console.log("DESIGN.md's colors and radii are rewritten from tokens.css.");
  }
}
