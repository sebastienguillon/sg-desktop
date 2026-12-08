import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  commonTail,
  extensionOf,
  isIgnoredDirectory,
  isInside,
  isWithin,
  normalizeRoot,
  rootsOverlap,
} from './paths';

describe('isIgnoredDirectory', () => {
  it('matches hidden, tool, system and media-bundle folders', () => {
    expect(isIgnoredDirectory('node_modules')).toBe(true);
    expect(isIgnoredDirectory('$RECYCLE.BIN')).toBe(true);
    expect(isIgnoredDirectory('System Volume Information')).toBe(true);
    expect(isIgnoredDirectory('.git')).toBe(true);
    expect(isIgnoredDirectory('Photos.photoslibrary')).toBe(true);
    expect(isIgnoredDirectory('Catalog.lrlibrary')).toBe(true);
    expect(isIgnoredDirectory('Extras')).toBe(false);
    expect(isIgnoredDirectory('Trips')).toBe(false);
  });
});

describe('extensionOf', () => {
  it('returns the lowercase extension without its dot', () => {
    expect(extensionOf('Clip.MKV')).toBe('mkv');
    expect(extensionOf('archive.tar.gz')).toBe('gz');
    expect(extensionOf('README')).toBe('');
  });
});

describe('normalizeRoot, isWithin and rootsOverlap', () => {
  it('normalizes trailing separators and relative segments', () => {
    const folder = path.resolve('library', 'media');
    expect(normalizeRoot(folder + path.sep)).toBe(folder);
    expect(normalizeRoot(path.join(folder, '..', 'media'))).toBe(folder);
    expect(normalizeRoot(path.parse(folder).root)).toBe(path.parse(folder).root);
  });

  it('detects containment and overlap without confusing sibling prefixes', () => {
    const films = path.resolve('library', 'films');
    expect(isWithin(films, films)).toBe(true);
    expect(isWithin(films, path.join(films, 'Classics'))).toBe(true);
    expect(isWithin(films, `${films} old`)).toBe(false);

    expect(rootsOverlap(films, films)).toBe(true);
    expect(rootsOverlap(films, path.join(films, 'Classics'))).toBe(true);
    expect(rootsOverlap(path.join(films, 'Classics'), films)).toBe(true);
    expect(rootsOverlap(films, `${films} old`)).toBe(false);
    expect(rootsOverlap(films, path.resolve('library', 'series'))).toBe(false);
  });
});

describe('isInside', () => {
  it('ignores case on macOS and Windows, and Unicode normalization on macOS', () => {
    const mac = '/Users/Claire/Library/Application Support/App';
    expect(isInside(mac, '/users/CLAIRE/library/application support/app/data.db', 'darwin')).toBe(
      true,
    );
    const accented = '/Users/René/Library/Application Support/App';
    expect(isInside(accented, `${accented.normalize('NFD')}/data.db`, 'darwin')).toBe(true);

    const windows = 'C:\\Users\\Claire\\AppData\\Roaming\\App';
    expect(isInside(windows, 'c:\\users\\claire\\appdata\\roaming\\app\\data.db', 'win32')).toBe(
      true,
    );
    expect(isInside(windows, 'C:/Users/Claire/AppData/Roaming/App/exports/a.json', 'win32')).toBe(
      true,
    );
    expect(isInside(windows, 'D:\\App\\a.json', 'win32')).toBe(false);
  });

  it('keeps case distinct on Linux', () => {
    const linux = '/home/claire/.config/App';
    expect(isInside(linux, '/home/claire/.config/App/data.db', 'linux')).toBe(true);
    expect(isInside(linux, '/home/claire/.config/app/data.db', 'linux')).toBe(false);
  });

  it('refuses siblings and parent traversals while allowing dotted filenames inside', () => {
    const data = '/Users/claire/Library/Application Support/App';
    expect(isInside(data, data, 'darwin')).toBe(true);
    expect(isInside(data, `${data}/`, 'darwin')).toBe(true);
    expect(isInside(data, `${data}/..export.json`, 'darwin')).toBe(true);
    expect(isInside(data, '/Users/claire/Library/Application Support', 'darwin')).toBe(false);
    expect(isInside(data, `${data}/../export.json`, 'darwin')).toBe(false);
    expect(isInside(data, `${data} backups/export.json`, 'darwin')).toBe(false);
  });
});

describe('commonTail', () => {
  it('counts matching trailing segments', () => {
    expect(commonTail(['a', 'Pictures', '2024', 'x.jpg'], ['b', 'Photos', '2024', 'x.jpg'])).toBe(
      2,
    );
    expect(commonTail(['2024', 'x.jpg'], ['old', '2024', 'x.jpg'])).toBe(2);
    expect(commonTail(['x.jpg'], ['y.jpg'])).toBe(0);
    expect(commonTail([], ['x.jpg'])).toBe(0);
  });
});
