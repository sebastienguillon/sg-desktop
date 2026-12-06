import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  commonTail,
  isIgnoredDirectory,
  isVideoFile,
  normalizeRoot,
  rootsOverlap,
  splitRelative,
  toAbsolute,
  toRelative,
} from './paths';

describe('paths', () => {
  it('knows video files by their extension, whatever its case', () => {
    expect(isVideoFile('Cold Harbor (1996).mkv')).toBe(true);
    expect(isVideoFile('OLD.AVI')).toBe(true);
    expect(isVideoFile(path.join('disc', 'VIDEO_TS', 'VTS_01_1.VOB'))).toBe(true);
    expect(isVideoFile('film.iso')).toBe(true);
    expect(isVideoFile('film.srt')).toBe(false);
    expect(isVideoFile('poster.jpg')).toBe(false);
    expect(isVideoFile('mkv')).toBe(false);
  });

  it('passes over hidden files', () => {
    expect(isVideoFile('._Cold Harbor (1996).mkv')).toBe(false);
    expect(isVideoFile('.hidden.mp4')).toBe(false);
  });

  it('does not enter tool, system and hidden folders', () => {
    expect(isIgnoredDirectory('node_modules')).toBe(true);
    expect(isIgnoredDirectory('$RECYCLE.BIN')).toBe(true);
    expect(isIgnoredDirectory('System Volume Information')).toBe(true);
    expect(isIgnoredDirectory('.git')).toBe(true);
    expect(isIgnoredDirectory('Photos.photoslibrary')).toBe(true);
    expect(isIgnoredDirectory('Extras')).toBe(false);
    expect(isIgnoredDirectory('Vance, Martin')).toBe(false);
  });

  it('stores a path below its folder with slashes, and gives it back as the system writes it', () => {
    const root = path.resolve('library', 'films');
    const file = path.join(root, 'Vance, Martin', 'Morning Fog.mkv');

    expect(toRelative(root, file)).toBe('Vance, Martin/Morning Fog.mkv');
    expect(toAbsolute(root, 'Vance, Martin/Morning Fog.mkv')).toBe(file);
    expect(toRelative(root, path.join(root, 'top.mkv'))).toBe('top.mkv');
  });

  it('splits a stored path into what is shown of it', () => {
    expect(splitRelative('Vance, Martin/1988/Morning Fog.MKV')).toEqual({
      dir: 'Vance, Martin/1988',
      name: 'Morning Fog.MKV',
      ext: 'mkv',
    });
    expect(splitRelative('top.avi')).toEqual({ dir: '', name: 'top.avi', ext: 'avi' });
  });

  it('shows names in composed form, as macOS may not hand them', () => {
    const decomposed = 'Lefe\u0300vre/Le Cafe\u0301 Noe\u0308l.avi';

    expect(splitRelative(decomposed)).toEqual({
      dir: 'Lefèvre',
      name: 'Le Café Noël.avi',
      ext: 'avi',
    });
  });

  it('writes a listed folder one way, without a trailing separator', () => {
    const folder = path.resolve('library', 'films');

    expect(normalizeRoot(folder + path.sep)).toBe(folder);
    expect(normalizeRoot(path.join(folder, '..', 'films'))).toBe(folder);
    expect(normalizeRoot(path.parse(folder).root)).toBe(path.parse(folder).root);
  });

  it('sees that one folder holds another, and that neighbours do not', () => {
    const films = path.resolve('library', 'films');

    expect(rootsOverlap(films, films)).toBe(true);
    expect(rootsOverlap(films, path.join(films, 'Classics'))).toBe(true);
    expect(rootsOverlap(path.join(films, 'Classics'), films)).toBe(true);
    expect(rootsOverlap(films, `${films} old`)).toBe(false);
    expect(rootsOverlap(films, path.resolve('library', 'series'))).toBe(false);
  });

  it('counts the trailing segments two paths share', () => {
    expect(commonTail('a/b/c.mkv', 'x/b/c.mkv')).toBe(2);
    expect(commonTail('a/c.mkv', 'c.mkv')).toBe(1);
    expect(commonTail('a/c.mkv', 'a/d.mkv')).toBe(0);
    expect(commonTail('c.mkv', 'c.mkv')).toBe(1);
  });
});
