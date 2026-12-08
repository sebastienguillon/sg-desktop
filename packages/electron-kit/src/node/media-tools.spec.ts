import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { findExecutable, locateMediaTools, mediaToolSearchDirs, pathDirs } from './media-tools';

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
  it('keeps the absolute folders of PATH in order and unquoted', () => {
    const tools = path.resolve('/tools/ffmpeg/bin');
    const quoted = path.resolve('/Program Files/ffmpeg/bin');
    expect(pathDirs([tools, '', ` "${quoted}" `].join(path.delimiter))).toEqual([tools, quoted]);
  });

  it('drops relative entries and handles undefined', () => {
    const tools = path.resolve('/tools/ffmpeg/bin');
    const value = ['.', 'bin', '..', '"node_modules/.bin"', tools].join(path.delimiter);
    expect(pathDirs(value)).toEqual([tools]);
    expect(pathDirs(undefined)).toEqual([]);
  });
});

describe('locateMediaTools and findExecutable', () => {
  let dir: string;

  beforeEach(() => {
    dir = mkdtempSync(path.join(os.tmpdir(), 'electron-kit-media-'));
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  });

  it('prefers envVar override, then resources/bin, then absolute PATH folders, then well-known folders', () => {
    const overrideDir = path.join(dir, 'override');
    const resourcesDir = path.join(dir, 'resources');
    const bundledDir = path.join(resourcesDir, 'bin');
    const pathDir = path.join(dir, 'path-bin');
    const wellKnownDir = path.join(dir, 'well-known');

    const wellKnownFfmpeg = writeBinary(wellKnownDir, 'ffmpeg');
    const wellKnownFfprobe = writeBinary(wellKnownDir, 'ffprobe');
    expect(
      locateMediaTools({
        envVar: 'APP_FFMPEG_DIR',
        resourcesDir,
        env: {},
        wellKnownDirs: [wellKnownDir],
      }),
    ).toEqual({
      ffmpeg: wellKnownFfmpeg,
      ffprobe: wellKnownFfprobe,
    });

    const pathFfmpeg = writeBinary(pathDir, 'ffmpeg');
    const pathFfprobe = writeBinary(pathDir, 'ffprobe');
    expect(
      locateMediaTools({
        envVar: 'APP_FFMPEG_DIR',
        resourcesDir,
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
      locateMediaTools({
        envVar: 'APP_FFMPEG_DIR',
        resourcesDir,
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
      locateMediaTools({
        envVar: 'APP_FFMPEG_DIR',
        resourcesDir,
        env: { APP_FFMPEG_DIR: overrideDir, PATH: pathDir },
        wellKnownDirs: [wellKnownDir],
      }),
    ).toEqual({
      ffmpeg: overrideFfmpeg,
      ffprobe: overrideFfprobe,
    });
  });

  it('ignores directories with the same name as the executable and returns null when missing', () => {
    const decoyDir = path.join(dir, 'decoy');
    mkdirSync(path.join(decoyDir, binaryName('ffmpeg')), { recursive: true });
    const realDir = path.join(dir, 'real');
    const realFfmpeg = writeBinary(realDir, 'ffmpeg');

    expect(findExecutable('ffmpeg', [decoyDir, realDir])).toBe(realFfmpeg);
    expect(
      locateMediaTools({
        resourcesDir: path.join(dir, 'missing-resources'),
        env: { PATH: ['.', 'bin', decoyDir].join(path.delimiter) },
        wellKnownDirs: [],
      }),
    ).toEqual({ ffmpeg: null, ffprobe: null });
  });

  it('drops blank override variables from mediaToolSearchDirs', () => {
    const pathDir = path.resolve('/tools/ffmpeg/bin');
    expect(
      mediaToolSearchDirs({
        envVar: 'APP_FFMPEG_DIR',
        resourcesDir: null,
        env: { APP_FFMPEG_DIR: '   ', PATH: pathDir },
        wellKnownDirs: [],
      }),
    ).toEqual([pathDir]);
  });
});
