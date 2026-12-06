import path from 'node:path';
import { isVideoExtension } from './formats';

/** macOS and Windows volumes are case-insensitive by default. */
export const caseInsensitive = process.platform === 'darwin' || process.platform === 'win32';

/** Directory names never worth listing: VCS/tool folders, OS junk, NAS metadata. */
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

/** Packages that hold derived or private copies (Photos, Final Cut…), not user files. */
const IGNORED_BUNDLE_SUFFIXES = [
  '.photoslibrary',
  '.photolibrary',
  '.aplibrary',
  '.fcpbundle',
  '.imovielibrary',
  '.tvlibrary',
  '.app',
  '.bundle',
  '.framework',
];

/** Hidden folders (a leading dot) are skipped too: `.git`, and what download tools set aside. */
export function isIgnoredDirectory(name: string): boolean {
  const lower = name.toLowerCase();
  return (
    name.startsWith('.') ||
    IGNORED_DIRECTORIES.has(lower) ||
    IGNORED_BUNDLE_SUFFIXES.some((suffix) => lower.endsWith(suffix))
  );
}

/**
 * A file the catalogue lists, by its name alone. Hidden files (including macOS `._` AppleDouble
 * files on external drives) are skipped.
 */
export function isVideoFile(filePath: string): boolean {
  const name = path.basename(filePath);
  return !name.startsWith('.') && isVideoExtension(extensionOf(name));
}

export function extensionOf(name: string): string {
  return path.extname(name).slice(1).toLowerCase();
}

/** `filePath`, which lies below `root`, as the catalogue stores it: `/`-separated, as on disk. */
export function toRelative(root: string, filePath: string): string {
  return path.relative(root, filePath).split(path.sep).join('/');
}

/** The path on this computer of the file stored as `relPath` below `root`. */
export function toAbsolute(root: string, relPath: string): string {
  return path.join(root, ...relPath.split('/'));
}

export interface PathParts {
  /** Folder below the root, `/`-separated, Unicode NFC; empty at the root. */
  readonly dir: string;
  /** File name, Unicode NFC (macOS may hand back decomposed names). */
  readonly name: string;
  readonly ext: string;
}

/** What is shown and searched of a file stored as `relPath`. */
export function splitRelative(relPath: string): PathParts {
  const slash = relPath.lastIndexOf('/');
  const name = relPath.slice(slash + 1);
  return {
    dir: relPath.slice(0, Math.max(slash, 0)).normalize('NFC'),
    name: name.normalize('NFC'),
    ext: extensionOf(name),
  };
}

/** Canonical form for comparing user-supplied root paths. */
export function normalizeRoot(input: string): string {
  const resolved = path.resolve(input);
  const root = path.parse(resolved).root;
  return resolved.length > root.length ? resolved.replace(/[\\/]+$/, '') : resolved;
}

function comparable(value: string): string {
  return caseInsensitive ? value.toLowerCase() : value;
}

/** True when `child` is `parent` itself or lives below it. */
export function isWithin(parent: string, child: string): boolean {
  const p = comparable(parent);
  const c = comparable(child);
  return c === p || c.startsWith(p.endsWith(path.sep) ? p : p + path.sep);
}

export function rootsOverlap(a: string, b: string): boolean {
  return isWithin(a, b) || isWithin(b, a);
}

/**
 * How many trailing segments the `/`-separated paths `a` and `b` share: 1 for the same name, 2 for
 * the same name and parent folder… Ranks identical files when one of them moved.
 */
export function commonTail(a: string, b: string): number {
  const left = a.split('/');
  const right = b.split('/');
  let same = 0;
  while (
    same < left.length &&
    same < right.length &&
    left[left.length - 1 - same] === right[right.length - 1 - same]
  ) {
    same++;
  }
  return same;
}
