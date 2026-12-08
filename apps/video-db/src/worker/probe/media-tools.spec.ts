import { chmodSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { makeTempDir, removeTempDir } from '../testing/temp-dir';
import { locateMediaTools } from './media-tools';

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

describe('locateMediaTools', () => {
  let dir: string;

  beforeEach(() => {
    dir = makeTempDir('media-tools');
  });

  afterEach(() => {
    removeTempDir(dir);
  });

  it('prefers VIDEO_DB_FFMPEG_DIR over resources/bin and PATH, and returns null when absent', () => {
    const overrideDir = path.join(dir, 'override');
    const resourcesDir = path.join(dir, 'resources');
    const pathDir = path.join(dir, 'path-bin');

    const bundledFfmpeg = writeBinary(path.join(resourcesDir, 'bin'), 'ffmpeg');
    const bundledFfprobe = writeBinary(path.join(resourcesDir, 'bin'), 'ffprobe');
    writeBinary(pathDir, 'ffmpeg');
    writeBinary(pathDir, 'ffprobe');

    expect(locateMediaTools(resourcesDir, { env: { PATH: pathDir }, wellKnownDirs: [] })).toEqual({
      ffmpeg: bundledFfmpeg,
      ffprobe: bundledFfprobe,
    });

    const overrideFfmpeg = writeBinary(overrideDir, 'ffmpeg');
    const overrideFfprobe = writeBinary(overrideDir, 'ffprobe');
    expect(
      locateMediaTools(resourcesDir, {
        env: { VIDEO_DB_FFMPEG_DIR: overrideDir, PATH: pathDir },
        wellKnownDirs: [],
      }),
    ).toEqual({
      ffmpeg: overrideFfmpeg,
      ffprobe: overrideFfprobe,
    });

    expect(
      locateMediaTools(path.join(dir, 'missing'), { env: { PATH: '' }, wellKnownDirs: [] }),
    ).toEqual({
      ffmpeg: null,
      ffprobe: null,
    });
  });
});
