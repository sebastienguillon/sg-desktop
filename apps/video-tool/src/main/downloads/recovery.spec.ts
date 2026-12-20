import type { CookiesBrowser, DownloadRecovery } from '@shared/model';
import { describe, expect, it } from 'vitest';
import type { DownloadFailure } from './recovery';
import { classifyFailure, failureMessage, recoveryFor } from './recovery';

/** What yt-dlp adds to the errors that ask to sign in. */
const HINT =
  'Use --cookies-from-browser or --cookies for the authentication. See  https://github.com/yt-dlp/yt-dlp/wiki/FAQ#how-do-i-pass-cookies-to-yt-dlp  for how to manually pass cookies. Also see  https://github.com/yt-dlp/…';
/**
 * YouTube's check as yt-dlp 2026.11.23 ends on it, cut at 300 characters, with U+FFFD for its
 * typographic apostrophe: what a line gives when it is not read in the encoding it was written in,
 * as this one was before yt-dlp was asked for UTF-8.
 */
const BOT_CHECK = `[youtube] zoo: Sign in to confirm you\uFFFDre not a bot. This helps protect our community. ${HINT}`;
/** yt-dlp says Chrome for every browser made from it. */
const LOCKED =
  'Could not copy Chrome cookie database. See  https://github.com/yt-dlp/yt-dlp/issues/7271  for more info';
const ENCRYPTED =
  'Failed to decrypt with DPAPI. See  https://github.com/yt-dlp/yt-dlp/issues/10927  for more info';
const MISSING =
  'could not find chromium cookies database in "C:\\Users\\x\\AppData\\Local\\Chromium\\User Data"';
const SAFARI =
  "[Errno 1] Operation not permitted: '/Users/x/Library/Containers/com.apple.Safari/Data/Library/Cookies/Cookies.binarycookies'";
const AGE = `[youtube] zoo: Sign in to confirm your age. This video may be inappropriate for some users. ${HINT}`;
const EMBEDDING =
  '[youtube] zoo: Video unavailable. Playback on other websites has been disabled by the video owner';

const botCheck: DownloadFailure = { kind: 'bot-check', message: BOT_CHECK };
const cookies = (
  browser: CookiesBrowser,
  issue: Extract<DownloadFailure, { kind: 'cookies' }>['issue'],
  message = LOCKED,
): DownloadFailure => ({ kind: 'cookies', browser, issue, message });
const other = (message: string): DownloadFailure => ({ kind: 'other', message });

describe('classifyFailure', () => {
  it('recognizes YouTube’s bot check, whatever becomes of its apostrophe and of the rest', () => {
    expect(classifyFailure(BOT_CHECK, null)).toEqual(botCheck);
    for (const message of [
      '[youtube] zoo: Sign in to confirm you’re not a bot',
      "[youtube] zoo: Sign in to confirm you're not a bot. Use --cookies",
      '[youtube] zoo: Sign in to confirm youre not a bot',
      '[youtube] zoo: Confirm that you are not a robot to watch this video',
      '[youtube:tab] zoo: YouTube said: Sign in to confirm you are not a BOT',
    ]) {
      expect(classifyFailure(message, 'firefox').kind).toBe('bot-check');
    }
  });

  it('takes no other failure for the bot check', () => {
    for (const message of [
      AGE,
      EMBEDDING,
      '[youtube] zoo: Private video. Sign in if you’ve been granted access to this video',
      // The video's id may hold the word.
      '[youtube] my-bot-0123: Video unavailable',
      // Another site: YouTube's embedded player would change nothing.
      '[vimeo] 76979871: Verify that you are not a robot',
      'Sign in to confirm you’re not a bot',
      '[generic] Unable to download webpage: HTTP Error 403: Forbidden',
    ]) {
      expect(classifyFailure(message, null)).toEqual(other(message));
    }
  });

  it('recognizes cookies that cannot be read, and tells why', () => {
    expect(classifyFailure(LOCKED, 'chrome')).toEqual(cookies('chrome', 'locked'));
    expect(classifyFailure(LOCKED, 'vivaldi')).toEqual(cookies('vivaldi', 'locked'));
    expect(classifyFailure(ENCRYPTED, 'edge')).toEqual(cookies('edge', 'encrypted', ENCRYPTED));
    expect(classifyFailure('failed to read from keyring', 'chromium')).toEqual(
      cookies('chromium', 'encrypted', 'failed to read from keyring'),
    );
    expect(classifyFailure(MISSING, 'chromium')).toEqual(cookies('chromium', 'missing', MISSING));
    expect(classifyFailure('could not find safari cookies database', 'safari').kind).toBe(
      'cookies',
    );
    expect(classifyFailure(SAFARI, 'safari')).toEqual(cookies('safari', 'unreadable', SAFARI));
  });

  it('recognizes the errors of the cookies that do not name them', () => {
    // Safari's, anywhere but on macOS.
    expect(classifyFailure('unsupported platform: win32', 'safari')).toEqual(
      cookies('safari', 'unreadable', 'unsupported platform: win32'),
    );
    // What Chrome encrypts its cookies with, on Windows and on Linux.
    for (const message of [
      'could not find local state file',
      'no encrypted key in Local State',
      'invalid key',
      'secretstorage not available as the `secretstorage` module is not installed',
      'kwallet-query command not found. KWallet and kwallet-query must be installed',
    ]) {
      expect(classifyFailure(message, 'chrome')).toEqual(cookies('chrome', 'encrypted', message));
    }
  });

  it('takes for cookies neither a site that asks for some, nor a run that read none', () => {
    // yt-dlp tells to pass cookies: it read them, and the site wants an account.
    expect(classifyFailure(AGE, 'firefox')).toEqual(other(AGE));
    expect(classifyFailure(LOCKED, null)).toEqual(other(LOCKED));
    expect(classifyFailure('Postprocessing: ffmpeg not found', 'chrome').kind).toBe('other');
    // Sites whose name holds a dot ask the same way.
    const registered = `[nfl.com:plus:replay] 123: This video is only available for registered users. ${HINT}`;
    expect(classifyFailure(registered, 'firefox')).toEqual(other(registered));
    expect(classifyFailure(`[bbc.co.uk] b0: Sign in to prove you are not a bot`, null).kind).toBe(
      'other',
    );
  });

  it('takes for cookies no error about a file whose name or folder holds the word', () => {
    for (const message of [
      "unable to open for writing: [Errno 2] No such file or directory: 'C:\\Videos\\Cookie database recipes.f137.mp4.part'",
      'Unable to rename file: [WinError 32] The process cannot access the file: "E:\\Cookies\\clip.mp4.part" -> "E:\\Cookies\\clip.mp4"',
      "[Errno 28] No space left on device: '/home/x/Videos/keyring unboxing.webm'",
      'Postprocessing: Error opening input files: Invalid data found when processing input',
      'unable to download video data: HTTP Error 403: Forbidden',
      // Neither a path nor a link that yt-dlp does not quote.
      'Cannot write video subtitles file C:\\Videos\\Cookie database recipes.en.vtt',
      'Unsupported URL: https://example.com/the cookie database',
      "unable to open for writing: [Errno 13] Permission denied: 'E:\\Saved\\Cookies'",
    ]) {
      expect(classifyFailure(message, 'firefox')).toEqual(other(message));
    }
    // The system's own error about the cookies ends on their path.
    const denied = "[Errno 13] Permission denied: '/home/x/.config/google-chrome/Default/Cookies'";
    expect(classifyFailure(denied, 'chrome')).toEqual(cookies('chrome', 'unreadable', denied));
    const sqlite =
      "[Errno 13] Permission denied: '/home/x/.mozilla/firefox/a.default/cookies.sqlite'";
    expect(classifyFailure(sqlite, 'firefox').kind).toBe('cookies');
    expect(classifyFailure('database is locked', 'firefox')).toEqual(
      cookies('firefox', 'unreadable', 'database is locked'),
    );
  });
});

describe('recoveryFor', () => {
  it('leaves the cookies out when they cannot be read, and says why', () => {
    expect(recoveryFor(cookies('chrome', 'locked'), [])).toEqual({
      recovery: 'no-cookies',
      note: 'Without Chrome’s cookies: Chrome keeps them locked while it is open.',
    });
    expect(recoveryFor(cookies('edge', 'encrypted', ENCRYPTED), [])?.note).toBe(
      'Without Edge’s cookies: Edge encrypts them in a way yt-dlp cannot read.',
    );
    expect(recoveryFor(cookies('chromium', 'missing', MISSING), [])?.note).toBe(
      'Without Chromium’s cookies: yt-dlp found none.',
    );
    expect(recoveryFor(cookies('safari', 'unreadable', SAFARI), [])?.note).toBe(
      'Without Safari’s cookies, which yt-dlp could not read.',
    );
  });

  it('asks as YouTube’s embedded player after the bot check', () => {
    expect(recoveryFor(botCheck, [])).toEqual({
      recovery: 'embedded-player',
      note: 'As YouTube’s embedded player, because YouTube asked to sign in: the quality may be lower.',
    });
    expect(recoveryFor(botCheck, ['no-cookies'])?.recovery).toBe('embedded-player');
  });

  it('tries each way once, and none for a failure it does not recognize', () => {
    const both: DownloadRecovery[] = ['no-cookies', 'embedded-player'];
    expect(recoveryFor(botCheck, ['embedded-player'])).toBeNull();
    expect(recoveryFor(botCheck, both)).toBeNull();
    expect(recoveryFor(cookies('chrome', 'locked'), ['no-cookies'])).toBeNull();
    expect(recoveryFor(other(EMBEDDING), [])).toBeNull();
  });
});

describe('failureMessage', () => {
  it('tells a single failure it does not recognize in yt-dlp’s words', () => {
    expect(failureMessage([other(EMBEDDING)], null, 'win32')).toBe(EMBEDDING);
    expect(failureMessage([other(AGE)], 'firefox', 'linux')).toBe(AGE);
  });

  it('names the bot check and what the embedded player met, then what to do', () => {
    expect(failureMessage([botCheck, other(EMBEDDING)], null, 'win32')).toBe(
      'Cannot download from YouTube without signing in: it asks to confirm that you are not a bot. As its embedded player: [youtube] zoo: Video unavailable. Playback on other websites has been disabled by the video owner. Try again later, or on another network, or choose Firefox in Cookies once signed in to YouTube there.',
    );
    expect(failureMessage([botCheck, botCheck], null, 'darwin')).toBe(
      'Cannot download from YouTube without signing in: it asks to confirm that you are not a bot. Its embedded player is asked the same. Try again later, or on another network, or choose in Cookies a browser signed in to YouTube.',
    );
    // The cookies were read: the browser is not signed in.
    expect(failureMessage([botCheck, botCheck], 'firefox', 'win32')).toBe(
      'Cannot download from YouTube without signing in: it asks to confirm that you are not a bot. Its embedded player is asked the same. Try again later, or on another network, or sign in to YouTube in Firefox.',
    );
  });

  it('names the cookies that could not be read and what the run without them met', () => {
    // yt-dlp's own advice and links give way to the app's.
    expect(failureMessage([cookies('chrome', 'locked'), other(AGE)], 'chrome', 'win32')).toBe(
      'Cannot read Chrome’s cookies: Chrome keeps them locked while it is open. Without them: [youtube] zoo: Sign in to confirm your age. This video may be inappropriate for some users. Choose Firefox in Cookies: on Windows, Chrome also encrypts its cookies in a way yt-dlp cannot read, even once it is closed.',
    );
    expect(failureMessage([cookies('chrome', 'locked'), other(AGE)], 'chrome', 'linux')).toMatch(
      / Close Chrome, or choose Firefox in Cookies\.$/,
    );
    // Vivaldi's cookies can be read once it is closed, on Windows too.
    expect(
      failureMessage([cookies('vivaldi', 'locked'), other(EMBEDDING)], 'vivaldi', 'win32'),
    ).toBe(
      'Cannot read Vivaldi’s cookies: Vivaldi keeps them locked while it is open. Without them: [youtube] zoo: Video unavailable. Playback on other websites has been disabled by the video owner. Close Vivaldi, or choose Firefox in Cookies.',
    );
    expect(
      failureMessage(
        [cookies('brave', 'encrypted', ENCRYPTED), other(EMBEDDING)],
        'brave',
        'win32',
      ),
    ).toMatch(
      /^Cannot read Brave’s cookies: Brave encrypts them in a way yt-dlp cannot read\. .* Choose Firefox in Cookies\.$/,
    );
    expect(
      failureMessage(
        [cookies('chromium', 'missing', MISSING), other(EMBEDDING)],
        'chromium',
        'win32',
      ),
    ).toMatch(
      /^Cannot read Chromium’s cookies: yt-dlp found none\. .* Choose in Cookies a browser you use\.$/,
    );
    expect(
      failureMessage(
        [cookies('firefox', 'unreadable', 'database disk image is malformed.'), other(EMBEDDING)],
        'firefox',
        'win32',
      ),
    ).toMatch(
      /^Cannot read Firefox’s cookies: database disk image is malformed\. .* Choose another browser in Cookies\.$/,
    );
    expect(
      failureMessage(
        [cookies('safari', 'unreadable', 'unsupported platform: win32'), other(EMBEDDING)],
        'safari',
        'win32',
      ),
    ).toMatch(
      /^Cannot read Safari’s cookies: unsupported platform: win32\. .* Choose Firefox in Cookies\.$/,
    );
  });

  it('names all three runs of a download that left the cookies out, then met the bot check', () => {
    expect(
      failureMessage([cookies('chrome', 'locked'), botCheck, other(EMBEDDING)], 'chrome', 'darwin'),
    ).toBe(
      'Cannot read Chrome’s cookies: Chrome keeps them locked while it is open. Without them, YouTube asks to sign in to confirm that you are not a bot. As its embedded player: [youtube] zoo: Video unavailable. Playback on other websites has been disabled by the video owner. Close Chrome, or choose Firefox in Cookies.',
    );
  });

  it('starts with Cannot, and leaves out what yt-dlp advises at its own command line', () => {
    // What yt-dlp ends on for an error it did not expect, and for one of its known issues.
    const bug =
      '[youtube] zoo: Unable to extract initial player response; please report this issue on  https://github.com/yt-dlp/yt-dlp/issues?q= , filling out the appropriate issue template. Confirm you are on the latest version using  yt-dlp -U';
    const known =
      '[youtube] zoo: Some formats are missing. See  https://github.com/yt-dlp/yt-dlp/issues/12482  for more info';
    // How yt-dlp tells to sign in on a site that also takes a password.
    const account =
      '[vimeo] 76979871: This video is only available for registered users. Use --cookies, --cookies-from-browser, --username and --password, --netrc-cmd, or --netrc (vimeo) to provide account credentials. See  https://github.com/yt-dlp/yt-dlp/wiki/FAQ#how-do-i-pass-cookies-to-yt-dlp  for how to manually pass cookies';
    const messages = [
      failureMessage([botCheck, other(AGE)], null, 'win32'),
      failureMessage([botCheck, other(bug)], null, 'win32'),
      failureMessage([cookies('chrome', 'locked'), botCheck, other(known)], 'chrome', 'win32'),
      failureMessage([cookies('chrome', 'locked'), botCheck, botCheck], 'chrome', 'win32'),
      failureMessage([cookies('edge', 'encrypted', ENCRYPTED), other(AGE)], 'edge', 'win32'),
      failureMessage([cookies('opera', 'unreadable', ENCRYPTED), other(AGE)], 'opera', 'win32'),
      failureMessage([cookies('chrome', 'locked'), other(account)], 'chrome', 'win32'),
    ];
    for (const message of messages) {
      expect(message).toMatch(/^Cannot /);
      expect(message).not.toMatch(/https?:|github|--cookies|--username|yt-dlp -U|\uFFFD/);
    }
    expect(messages[6]).toMatch(
      / Without them: \[vimeo\] 76979871: This video is only available for registered users\. Choose Firefox /,
    );
    expect(messages[1]).toBe(
      'Cannot download from YouTube without signing in: it asks to confirm that you are not a bot. As its embedded player: [youtube] zoo: Unable to extract initial player response. Try again later, or on another network, or choose Firefox in Cookies once signed in to YouTube there.',
    );
    expect(messages[5]).toMatch(/^Cannot read Opera’s cookies: Failed to decrypt with DPAPI\. /);
  });
});
