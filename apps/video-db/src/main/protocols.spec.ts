import { frameUrl, posterUrl } from '@shared/desktop-api';
import { describe, expect, it, vi } from 'vitest';
import { contentSecurityPolicy, pictureOf } from './protocols';

// Electron is only there inside the app; what is tested here uses none of it.
vi.mock('electron', () => ({ net: {}, protocol: {} }));

const FRAME = '0123456789abcdef0123456789abcdef.jpg';

describe('pictureOf', () => {
  it('is the file that the address of a poster names', () => {
    expect(pictureOf(posterUrl('12.jpg', 1796024137712))).toEqual({
      kind: 'poster',
      file: '12.jpg',
    });
    expect(pictureOf('poster://film/7.webp')?.file).toBe('7.webp');
    expect(pictureOf('poster://film/7.png?v=0')?.file).toBe('7.png');
  });

  it('is the file that the address of a frame names', () => {
    expect(pictureOf(frameUrl(FRAME))).toEqual({ kind: 'frame', file: FRAME });
    // A frame is not a poster, nor the other way round.
    expect(pictureOf(`poster://film/${FRAME}`)).toBeNull();
    expect(pictureOf('poster://frame/12.jpg')).toBeNull();
  });

  it('is nothing for what is not the name of a picture, a way out of their folders least of all', () => {
    expect(pictureOf('poster://film/../catalogue.db')).toBeNull();
    expect(pictureOf('poster://film/sub/12.jpg')).toBeNull();
    expect(pictureOf('poster://film/%2e%2e%2fcatalogue.db')).toBeNull();
    expect(pictureOf('poster://film/12.jpg.exe')).toBeNull();
    expect(pictureOf('poster://film/lookup-key')).toBeNull();
    expect(pictureOf('poster://film/')).toBeNull();
    expect(pictureOf('poster://frame/../catalogue.db')).toBeNull();
    expect(pictureOf(`poster://frame/sub/${FRAME}`)).toBeNull();
    expect(pictureOf('not a url')).toBeNull();
  });
});

describe('contentSecurityPolicy', () => {
  it('lets the window show posters, and reach no website', () => {
    const policy = contentSecurityPolicy(null);

    expect(policy).toContain("img-src 'self' data: poster:");
    expect(policy).toContain("connect-src 'self';");
    expect(policy).not.toContain('http');
  });

  it('lets the window reach the development server it is loaded from, and nothing else', () => {
    expect(contentSecurityPolicy('http://localhost:4319')).toContain(
      "connect-src 'self' ws://localhost:4319;",
    );
  });
});
