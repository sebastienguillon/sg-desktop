import type { PathParts } from '@sg/electron-kit/node';
import {
  caseInsensitive,
  commonTail as commonTailSegments,
  extensionOf,
  isIgnoredDirectory,
  isWithin,
  normalizeRoot,
  rootsOverlap,
} from '@sg/electron-kit/node';
import path from 'node:path';
import { isVideoExtension } from './formats';

export type { PathParts };
export { caseInsensitive, extensionOf, isIgnoredDirectory, isWithin, normalizeRoot, rootsOverlap };

/**
 * A file the catalog lists, by its name alone. Hidden files (including macOS `._` AppleDouble
 * files on external drives) are skipped.
 */
export function isVideoFile(filePath: string): boolean {
  const name = path.basename(filePath);
  return !name.startsWith('.') && isVideoExtension(extensionOf(name));
}

/** `filePath`, which lies below `root`, as the catalog stores it: `/`-separated, as on disk. */
export function toRelative(root: string, filePath: string): string {
  return path.relative(root, filePath).split(path.sep).join('/');
}

/** The path on this computer of the file stored as `relPath` below `root`. */
export function toAbsolute(root: string, relPath: string): string {
  return path.join(root, ...relPath.split('/'));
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

/**
 * How many trailing segments the `/`-separated paths `a` and `b` share: 1 for the same name, 2 for
 * the same name and parent folder… Ranks identical files when one of them moved.
 */
export function commonTail(a: string, b: string): number {
  return commonTailSegments(a.split('/'), b.split('/'));
}
