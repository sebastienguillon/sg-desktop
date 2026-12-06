import { chmodSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { makeTempDir, removeTempDir } from '../testing/temp-dir';
import { locateMediaTools, pathDirs } from './media-tools';

function binaryName(name: 'ffmpeg' | 'ffprobe'): string {
  return process.platform === 'win32' ? `${name}.exe` : name;
}

function writeBinary(dir: string, name: 'ffmpeg' | 'ffprobe'): string {
  mkdirSync(dir, { recursive: true });
  const target = path.join(dir, binaryName(name));
  writeFileSync(target, '');
  if (process.platform !== 'win32') {
    chmodSync(target, 0o755);
  }
  return target;
}

describe('pathDirs', () => {
  it('keeps the absolute folders of the PATH, in order, unquoted', () => {
    const tools = path.resolve('/tools/ffmpeg/bin');
    const quoted = path.resolve('/Program Files/ffmpeg/bin');
    expect(pathDirs([tools, '', ` "${quoted}" `].join(path.delimiter))).toEqual([tools, quoted]);
  });

  it('leaves out the folders that depend on where the app was started', () => {
    const tools = path.resolve('/tools/ffmpeg/bin');
    const value = ['.', 'bin', '..', '"node_modules/.bin"', tools].join(path.delimiter);
    expect(pathDirs(value)).toEqual([tools]);
    expect(pathDirs(undefined)).toEqual([]);
  });
});

describe('locateMediaTools', () => {
  let dir: string;

  beforeEach(() => {
    dir = makeTempDir('media-tools');
  });

  afterEach(() => {
    removeTempDir(dir);
  });

  it('prefers VIDEO_DB_FFMPEG_DIR, then resources/bin, then absolute PATH folders, then well-known folders', () => {
    const overrideDir = path.join(dir, 'override');
    const resourcesDir = path.join(dir, 'resources');
    const bundledDir = path.join(resourcesDir, 'bin');
    const pathDir = path.join(dir, 'path-bin');
    const wellKnownDir = path.join(dir, 'well-known');

    const wellKnownFfmpeg = writeBinary(wellKnownDir, 'ffmpeg');
    const wellKnownFfprobe = writeBinary(wellKnownDir, 'ffprobe');
    expect(locateMediaTools(resourcesDir, { env: {}, wellKnownDirs: [wellKnownDir] })).toEqual({
      ffmpeg: wellKnownFfmpeg,
      ffprobe: wellKnownFfprobe,
    });

    const pathFfmpeg = writeBinary(pathDir, 'ffmpeg');
    const pathFfprobe = writeBinary(pathDir, 'ffprobe');
    expect(
      locateMediaTools(resourcesDir, {
        env: { PATH: ['.', 'bin', `"${pathDir}"`].join(path.delimiter) },
        wellKnownDirs: [wellKnownDir],
      }),
    ).toEqual({
      ffmpeg: pathFfmpeg,
      ffprobe: pathFfprobe,
    });

    const bundledFfmpeg = writeBinary(bundledDir, 'ffmpeg');
    const bundledFfprobe = writeBinary(bundledDir, 'ffprobe');
    expect(
      locateMediaTools(resourcesDir, {
        env: { PATH: pathDir },
        wellKnownDirs: [wellKnownDir],
      }),
    ).toEqual({
      ffmpeg: bundledFfmpeg,
      ffprobe: bundledFfprobe,
    });

    const overrideFfmpeg = writeBinary(overrideDir, 'ffmpeg');
    const overrideFfprobe = writeBinary(overrideDir, 'ffprobe');
    expect(
      locateMediaTools(resourcesDir, {
        env: { VIDEO_DB_FFMPEG_DIR: overrideDir, PATH: pathDir },
        wellKnownDirs: [wellKnownDir],
      }),
    ).toEqual({
      ffmpeg: overrideFfmpeg,
      ffprobe: overrideFfprobe,
    });
  });

  it('returns null instead of bare names when no folder has the executables', () => {
    expect(
      locateMediaTools(path.join(dir, 'missing-resources'), {
        env: { PATH: ['.', 'bin', path.join(dir, 'empty-bin')].join(path.delimiter) },
        wellKnownDirs: [],
      }),
    ).toEqual({ ffmpeg: null, ffprobe: null });
  });
});
