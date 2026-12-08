import type { PathParts } from '@sg/electron-kit/node';
import {
  caseInsensitive,
  commonTail,
  extensionOf,
  isIgnoredDirectory,
  isWithin,
  normalizeRoot,
  rootsOverlap,
} from '@sg/electron-kit/node';
import path from 'node:path';
import { formatOf } from './formats';

export type { PathParts };
export {
  caseInsensitive,
  commonTail,
  extensionOf,
  isIgnoredDirectory,
  isWithin,
  normalizeRoot,
  rootsOverlap,
};

/** Hidden files (including macOS `._` AppleDouble files on external drives) are skipped. */
export function isIndexable(filePath: string): boolean {
  const name = path.basename(filePath);
  return !name.startsWith('.') && formatOf(extensionOf(name)) !== undefined;
}

/** True when a folder between `root` and `filePath` is one the crawler skips. */
export function isInIgnoredDirectory(root: string, filePath: string): boolean {
  const segments = path.relative(root, filePath).split(path.sep);
  return segments.slice(0, -1).some(isIgnoredDirectory);
}

export function splitPath(root: string, filePath: string): PathParts {
  const dir = path.relative(root, path.dirname(filePath)).split(path.sep).join('/');
  const name = path.basename(filePath);
  return { dir: dir.normalize('NFC'), name: name.normalize('NFC'), ext: extensionOf(name) };
}

/**
 * `a` and `b` name the same folder on this computer (Unicode NFC; any case on macOS and Windows).
 */
export function samePath(a: string, b: string, insensitive = caseInsensitive): boolean {
  const fold = (value: string): string => {
    const nfc = value.normalize('NFC');
    return insensitive ? nfc.toLowerCase() : nfc;
  };
  return fold(a) === fold(b);
}

/**
 * Segments of an absolute path written on `platform` (`win32`: either separator), empty ones
 * dropped.
 */
export function pathSegments(value: string, platform: string): string[] {
  return value.split(platform === 'win32' ? /[\\/]/ : '/').filter((segment) => segment !== '');
}

/**
 * Bounds of the `path` range holding everything below `dir`, for an index range scan:
 * every descendant sorts strictly between `dir + sep` and `dir + (sep + 1)`.
 */
export function descendantRange(dir: string): readonly [string, string] {
  const prefix = dir.endsWith(path.sep) ? dir : dir + path.sep;
  const upper = prefix.slice(0, -1) + String.fromCharCode(path.sep.charCodeAt(0) + 1);
  return [prefix, upper];
}
