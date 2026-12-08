import path from 'node:path';

/** macOS and Windows volumes are case-insensitive by default. */
export const caseInsensitive = process.platform === 'darwin' || process.platform === 'win32';

/** Directory names never worth scanning: VCS/tool folders, OS junk, NAS metadata. */
const IGNORED_DIRECTORIES = new Set([
  'node_modules',
  '$recycle.bin',
  'system volume information',
  '@eadir',
  '#recycle',
  '#snapshot',
  '__macosx',
  'lost+found',
]);

/** Packages that hold derived or private copies (Photos, Lightroom, Final Cut…), not user files. */
const IGNORED_BUNDLE_SUFFIXES = [
  '.photoslibrary',
  '.photolibrary',
  '.aplibrary',
  '.lrdata',
  '.lrlibrary',
  '.fcpbundle',
  '.imovielibrary',
  '.tvlibrary',
  '.app',
  '.bundle',
  '.framework',
];

/** True when `name` is a hidden, system, tool or media-bundle directory that crawlers skip. */
export function isIgnoredDirectory(name: string): boolean {
  const lower = name.toLowerCase();
  return (
    name.startsWith('.') ||
    IGNORED_DIRECTORIES.has(lower) ||
    IGNORED_BUNDLE_SUFFIXES.some((suffix) => lower.endsWith(suffix))
  );
}

/** Lowercase file extension without the leading dot, or empty string when there is none. */
export function extensionOf(name: string): string {
  return path.extname(name).slice(1).toLowerCase();
}

export interface PathParts {
  /** Folder relative to the root, `/`-separated, Unicode NFC; empty at the root. */
  readonly dir: string;
  /** File name, Unicode NFC (macOS may hand back decomposed names). */
  readonly name: string;
  readonly ext: string;
}

/** Canonical form for comparing user-supplied root paths, without trailing separators. */
export function normalizeRoot(input: string): string {
  const resolved = path.resolve(input);
  const root = path.parse(resolved).root;
  return resolved.length > root.length ? resolved.replace(/[\\/]+$/, '') : resolved;
}

function comparable(value: string): string {
  return caseInsensitive ? value.toLowerCase() : value;
}

/** True when normalized `child` is `parent` itself or lives below it on the current platform. */
export function isWithin(parent: string, child: string): boolean {
  const p = comparable(parent);
  const c = comparable(child);
  return c === p || c.startsWith(p.endsWith(path.sep) ? p : p + path.sep);
}

/** True when either normalized folder root contains the other. */
export function rootsOverlap(a: string, b: string): boolean {
  return isWithin(a, b) || isWithin(b, a);
}

/**
 * True when `child` is `parent` or inside it. macOS and Windows volumes ignore case (and Unicode
 * normalization), so the comparison folds both there.
 */
export function isInside(
  parent: string,
  child: string,
  platform: NodeJS.Platform = process.platform,
): boolean {
  const paths = platform === 'win32' ? path.win32 : path.posix;
  const fold = (value: string): string =>
    platform === 'darwin' || platform === 'win32' ? value.normalize('NFC').toLowerCase() : value;
  const relative = paths.relative(fold(parent), fold(child));
  return (
    relative === '' ||
    (relative !== '..' && !relative.startsWith(`..${paths.sep}`) && !paths.isAbsolute(relative))
  );
}

/**
 * How many trailing path segments `a` and `b` share: 1 for the same name, 2 for the same name and
 * parent folder, and so on. Ranks candidate matches when an identical file moved.
 */
export function commonTail(a: readonly string[], b: readonly string[]): number {
  let same = 0;
  while (same < a.length && same < b.length && a[a.length - 1 - same] === b[b.length - 1 - same]) {
    same++;
  }
  return same;
}
