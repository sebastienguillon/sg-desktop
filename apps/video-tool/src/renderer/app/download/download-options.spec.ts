import { DEFAULT_DOWNLOAD_OPTIONS } from '@shared/model';
import { ytDlpInfo } from '../testing/fake-desktop';
import { cookiesIssue, impersonationIssue, QUALITY_CHOICES } from './download-options';

describe('impersonationIssue', () => {
  const chromeOnly = { ...ytDlpInfo, impersonateTargets: ['chrome' as const] };

  it('has nothing to say when yt-dlp can pass for the browser chosen', () => {
    expect(impersonationIssue(DEFAULT_DOWNLOAD_OPTIONS, ytDlpInfo)).toBeNull();
    expect(impersonationIssue(DEFAULT_DOWNLOAD_OPTIONS, chromeOnly)).toBeNull();
  });

  it('has nothing to say when impersonation is off, or while no yt-dlp is known', () => {
    const edge = { ...DEFAULT_DOWNLOAD_OPTIONS, impersonateTarget: 'edge' as const };
    expect(impersonationIssue({ ...edge, impersonate: false }, chromeOnly)).toBeNull();
    expect(impersonationIssue(edge, null)).toBeNull();
  });

  it('offers Video Tool’s own copy in place of one installed otherwise', () => {
    const options = { ...DEFAULT_DOWNLOAD_OPTIONS, impersonateTarget: 'edge' as const };
    expect(impersonationIssue(options, chromeOnly)).toBe(
      'This yt-dlp cannot impersonate Edge: turn this off, or download Video Tool’s own copy in Settings.',
    );
    expect(
      impersonationIssue(DEFAULT_DOWNLOAD_OPTIONS, { ...ytDlpInfo, impersonateTargets: [] }),
    ).toBe(
      'This yt-dlp cannot impersonate Chrome: turn this off, or download Video Tool’s own copy in Settings.',
    );
    expect(impersonationIssue(options, { ...chromeOnly, source: 'managed' })).toBe(
      'This yt-dlp cannot impersonate Edge: turn this off.',
    );
  });
});

describe('cookiesIssue', () => {
  const from = (cookiesFrom: (typeof DEFAULT_DOWNLOAD_OPTIONS)['cookiesFrom']) => ({
    ...DEFAULT_DOWNLOAD_OPTIONS,
    cookiesFrom,
  });

  it('has nothing to say without cookies, or for a browser whose cookies yt-dlp reads', () => {
    expect(cookiesIssue(from(null), 'win32')).toBeNull();
    expect(cookiesIssue(from('firefox'), 'win32')).toBeNull();
    // Once closed.
    expect(cookiesIssue(from('vivaldi'), 'win32')).toBeNull();
    expect(cookiesIssue(from('chrome'), 'darwin')).toBeNull();
    expect(cookiesIssue(from('chrome'), 'linux')).toBeNull();
    expect(cookiesIssue(from('safari'), 'darwin')).toBeNull();
  });

  it('names Firefox for the browsers that keep their cookies to themselves on Windows', () => {
    expect(cookiesIssue(from('chrome'), 'win32')).toBe(
      'On Windows, yt-dlp cannot read Chrome’s cookies: choose Firefox.',
    );
    expect(cookiesIssue(from('edge'), 'win32')).toBe(
      'On Windows, yt-dlp cannot read Edge’s cookies: choose Firefox.',
    );
    expect(cookiesIssue(from('brave'), 'win32')).toBe(
      'On Windows, yt-dlp cannot read Brave’s cookies: choose Firefox.',
    );
  });

  it('says that Safari’s cookies are read on macOS only', () => {
    expect(cookiesIssue(from('safari'), 'win32')).toBe(
      'yt-dlp reads Safari’s cookies on macOS only: choose another browser.',
    );
    expect(cookiesIssue(from('safari'), 'linux')).toBe(
      'yt-dlp reads Safari’s cookies on macOS only: choose another browser.',
    );
  });
});

describe('QUALITY_CHOICES', () => {
  it('lists the qualities in their order, with their labels', () => {
    expect(QUALITY_CHOICES.map(({ value, label }) => `${value}: ${label}`)).toEqual([
      'best: Best available',
      '2160: Up to 2160p (4K)',
      '1440: Up to 1440p',
      '1080: Up to 1080p',
      '720: Up to 720p',
      '480: Up to 480p',
      'audio: Audio only',
    ]);
  });
});
