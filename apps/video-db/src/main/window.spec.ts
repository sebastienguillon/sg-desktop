import { describe, expect, it, vi } from 'vitest';
import { isExternalPage, originOf } from './window';

// Electron is only there inside the app; `originOf` uses none of it.
vi.mock('electron', () => ({ BrowserWindow: vi.fn(), nativeTheme: {}, shell: {} }));

describe('originOf', () => {
  it('is the scheme and host of a URL, the port included', () => {
    expect(originOf('app://bundle/folders')).toBe('app://bundle');
    expect(originOf('http://localhost:4320/index.html?x=1#y')).toBe('http://localhost:4320');
    expect(originOf('APP://Bundle/')).toBe('app://bundle');
  });

  it('tells apart pages whose origin Node calls "null"', () => {
    expect(originOf('app://bundle/')).not.toBe(originOf('file:///C:/evil.html'));
    expect(originOf('app://bundle/')).not.toBe(originOf('data:text/html,<p>hi</p>'));
    expect(originOf('app://bundle/')).not.toBe(originOf('app://other/'));
  });

  it('is null for what is not a URL', () => {
    expect(originOf('not a url')).toBeNull();
    expect(originOf('')).toBeNull();
  });
});

describe('isExternalPage', () => {
  it('lets the browser open the pages of TMDb and IMDb that the interface links to', () => {
    expect(isExternalPage('https://www.themoviedb.org/movie/4120')).toBe(true);
    expect(isExternalPage('https://www.themoviedb.org/settings/api')).toBe(true);
    expect(isExternalPage('https://www.imdb.com/title/tt0104120/')).toBe(true);
  });

  it('opens no other page', () => {
    expect(isExternalPage('http://www.themoviedb.org/movie/4120')).toBe(false);
    expect(isExternalPage('https://www.themoviedb.org.evil.example/movie/4120')).toBe(false);
    expect(isExternalPage('https://evil.example/?https://www.imdb.com')).toBe(false);
    expect(isExternalPage('file:///C:/Windows/System32/calc.exe')).toBe(false);
    expect(isExternalPage('not a url')).toBe(false);
  });
});
