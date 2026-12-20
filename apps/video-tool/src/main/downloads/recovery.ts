/**
 * What Video Tool does by itself when yt-dlp fails in a way it recognizes: which failures those
 * are, how a download is run again for each, and what the download list says about it.
 *
 * Failures are recognized from the error yt-dlp ends on (see `ytDlpErrorSummary`), by a few words
 * that its messages have kept from one version to the next, never by a whole message: yt-dlp
 * rewords them, and an error not recognized is only shown as it is, as before.
 */
import { cookiesReadable } from '@shared/download';
import type { CookiesBrowser, DownloadRecovery } from '@shared/model';
import { BROWSER_NAMES } from '@shared/model';

/**
 * Why yt-dlp could not read a browser's cookies:
 * - `locked`: the browser is open and keeps other programs out of its cookie file, as Chrome and
 *   the browsers made from it do on Windows;
 * - `encrypted`: they are encrypted with a key yt-dlp cannot get: the browser's own on Windows
 *   (Chrome's app-bound encryption), a keyring that does not answer on Linux;
 * - `missing`: yt-dlp found no cookies for that browser, which is not installed or was never used;
 * - `unreadable`: anything else.
 */
export type CookiesIssue = 'locked' | 'encrypted' | 'missing' | 'unreadable';

/** A failure of yt-dlp, as far as Video Tool recognizes it. `message`: what yt-dlp said. */
export type DownloadFailure =
  | {
      readonly kind: 'cookies';
      readonly browser: CookiesBrowser;
      readonly issue: CookiesIssue;
      readonly message: string;
    }
  /**
   * YouTube asks to sign in "to confirm you're not a bot": by yt-dlp's reports, it answers so to a
   * whole network address, for a while.
   */
  | { readonly kind: 'bot-check'; readonly message: string }
  | { readonly kind: 'other'; readonly message: string };

/**
 * How yt-dlp starts an error about a site: `[youtube] abc: …`, `[youtube:tab] …`,
 * `[nfl.com:plus:replay] …`, with the site (`youtube`) and what follows the video's id. Errors
 * from before any site is asked (the cookies, the options) start otherwise, and so do the
 * system's own (`[Errno 13] …`, `[WinError 32] …`, which hold a space).
 */
const SITE_ERROR = /^\[([^\]\s:]+)(?::[^\]\s]+)*\] (?:\S+: )?(.*)$/s;
/**
 * YouTube's own words, which yt-dlp passes on: "Sign in to confirm you're not a bot". Only their
 * last one: YouTube rewords the rest, and the apostrophe is a typographic one, which comes as
 * U+FFFD when a line is not read in the encoding it was written in.
 */
const BOT_CHECK = /\b(?:ro)?bot\b/i;
/** What yt-dlp quotes in an error, a path or a name: it may hold any word. */
const QUOTED = /'[^']*'|"[^"]*"/g;
/**
 * What yt-dlp's errors say while it loads a browser's cookies, quoted paths aside: their database
 * ("Could not copy Chrome cookie database", "could not find firefox cookies database in …"), what
 * encrypts them (DPAPI and Chrome's "Local State" on Windows, a keyring on Linux), the system
 * ("unsupported platform: win32", for Safari's anywhere but on macOS), or SQLite's own words for a
 * database it cannot read.
 */
const COOKIES =
  /cookies? database|dpapi|keyring|kwallet|secretstorage|local state|^invalid key|^unsupported platform|^(?:database is locked|unable to open database file|database disk image is malformed|file is not a database)/i;
/**
 * The system's own error about the file of a browser's cookies, which yt-dlp passes on as it is
 * ("[Errno 1] Operation not permitted: '…/Cookies.binarycookies'", for Safari's without Full Disk
 * Access): `Cookies`, `cookies.sqlite` or `Cookies.binarycookies`.
 */
const COOKIES_FILE =
  /^\[(?:Errno|WinError) \d+\].*[\\/]cookies(?:\.sqlite|\.binarycookies)?['"]\s*$/is;
/**
 * yt-dlp's errors about the link, or about the files it writes, which end on a link or a path,
 * quoted or not: never about the cookies, whatever word that link or that path holds.
 */
const NOT_COOKIES =
  /^(?:unsupported url|unable to (?:open for writing|write data|download video data|rename file|create directory)|cannot write|(?:post|pre)processing:)/i;
/** "Could not copy Chrome cookie database": yt-dlp says Chrome for every browser made from it. */
const LOCKED = /could not copy/i;
/** "Failed to decrypt with DPAPI", "failed to read from keyring", "no encrypted key in Local State". */
const ENCRYPTED = /dpapi|keyring|kwallet|secretstorage|local state|^invalid key/i;
/** "could not find chrome cookies database in …", "custom safari cookies database not found". */
const MISSING = /could not find|not found/i;

/**
 * What kind of failure `message` is, the error yt-dlp ended on. `cookiesFrom`: the browser whose
 * cookies that run was reading, `null` when it read none.
 */
export function classifyFailure(
  message: string,
  cookiesFrom: CookiesBrowser | null,
): DownloadFailure {
  const [, site = null, said = ''] = SITE_ERROR.exec(message) ?? [];
  // Not in the video's id, which may hold any word.
  if (site === 'youtube' && BOT_CHECK.test(said)) {
    return { kind: 'bot-check', message };
  }
  // The cookies are read before any site is asked: an error that names a site is not about them,
  // even when it tells to pass some.
  if (cookiesFrom !== null && site === null && !NOT_COOKIES.test(message)) {
    // Not in a path it quotes, as the one of the video it could not write.
    const plain = message.replace(QUOTED, '');
    if (COOKIES.test(plain) || COOKIES_FILE.test(message)) {
      return { kind: 'cookies', browser: cookiesFrom, issue: cookiesIssue(plain), message };
    }
  }
  return { kind: 'other', message };
}

/** Why, from yt-dlp's words without what they quote. */
function cookiesIssue(plain: string): CookiesIssue {
  if (LOCKED.test(plain)) {
    return 'locked';
  }
  if (ENCRYPTED.test(plain)) {
    return 'encrypted';
  }
  return MISSING.test(plain) ? 'missing' : 'unreadable';
}

/** A way to run a download again, and what the download list says of it. */
export interface RecoveryPlan {
  readonly recovery: DownloadRecovery;
  /** What is changed, and why: shown while the download runs again, and once it is saved. */
  readonly note: string;
}

/**
 * How to run a download again after `failure`; `null` when Video Tool knows no other way, or has
 * tried it already (`applied`): each way is tried once, so a download runs three times at most.
 */
export function recoveryFor(
  failure: DownloadFailure,
  applied: readonly DownloadRecovery[],
): RecoveryPlan | null {
  const plan = planFor(failure);
  return plan === null || applied.includes(plan.recovery) ? null : plan;
}

function planFor(failure: DownloadFailure): RecoveryPlan | null {
  switch (failure.kind) {
    case 'cookies': {
      const browser = BROWSER_NAMES[failure.browser];
      return {
        recovery: 'no-cookies',
        note:
          failure.issue === 'unreadable'
            ? `Without ${browser}’s cookies, which yt-dlp could not read.`
            : `Without ${browser}’s cookies: ${cookiesReason(failure)}.`,
      };
    }
    case 'bot-check':
      return {
        recovery: 'embedded-player',
        note: 'As YouTube’s embedded player, because YouTube asked to sign in: the quality may be lower.',
      };
    case 'other':
      return null;
  }
}

/**
 * Why a download failed, for the download list. `failures`: how each of its runs ended, in order.
 * A single failure that Video Tool does not recognize is told in yt-dlp's words. Otherwise the
 * message names what each run met, then what the user can do, in the app's own terms.
 * `cookiesFrom`: the browser chosen in Cookies, `null` for none.
 */
export function failureMessage(
  failures: readonly DownloadFailure[],
  cookiesFrom: CookiesBrowser | null,
  platform: NodeJS.Platform,
): string {
  const [first] = failures;
  if (first === undefined) {
    return 'yt-dlp failed.';
  }
  if (failures.length === 1 && first.kind === 'other') {
    return first.message;
  }
  const outcomes = failures.map((failure, index) => outcome(failure, failures[index - 1]));
  return [...outcomes, advice(failures, cookiesFrom, platform)].join(' ');
}

/** How a run ended, in a sentence; `previous`: the failure it was run again after, if any. */
function outcome(failure: DownloadFailure, previous: DownloadFailure | undefined): string {
  switch (failure.kind) {
    case 'cookies':
      return `Cannot read ${BROWSER_NAMES[failure.browser]}’s cookies: ${cookiesReason(failure)}.`;
    case 'bot-check':
      if (previous === undefined) {
        return 'Cannot download from YouTube without signing in: it asks to confirm that you are not a bot.';
      }
      return previous.kind === 'cookies'
        ? 'Without them, YouTube asks to sign in to confirm that you are not a bot.'
        : 'Its embedded player is asked the same.';
    case 'other': {
      const said = sentence(withoutAdvice(failure.message));
      if (previous === undefined) {
        return said;
      }
      return `${previous.kind === 'cookies' ? 'Without them' : 'As its embedded player'}: ${said}`;
    }
  }
}

/** What follows "… cookies: ", without its period. */
function cookiesReason(failure: Extract<DownloadFailure, { kind: 'cookies' }>): string {
  const browser = BROWSER_NAMES[failure.browser];
  switch (failure.issue) {
    case 'locked':
      return `${browser} keeps them locked while it is open`;
    case 'encrypted':
      return `${browser} encrypts them in a way yt-dlp cannot read`;
    case 'missing':
      return 'yt-dlp found none';
    case 'unreadable':
      return withoutPeriod(withoutAdvice(failure.message));
  }
}

/**
 * What the user can do about `failures`. About the cookies first, which they chose to pass. For
 * YouTube's check, which by yt-dlp's reports is on the network address and lifts after a while:
 * waiting, another network, or an account's cookies.
 */
function advice(
  failures: readonly DownloadFailure[],
  cookiesFrom: CookiesBrowser | null,
  platform: NodeJS.Platform,
): string {
  const cookies = failures.find((failure) => failure.kind === 'cookies');
  if (cookies !== undefined) {
    return cookiesAdvice(cookies, platform);
  }
  const later = 'Try again later, or on another network';
  if (cookiesFrom !== null) {
    return `${later}, or sign in to YouTube in ${BROWSER_NAMES[cookiesFrom]}.`;
  }
  // On Windows, Firefox is the browser whose cookies yt-dlp reads, open or not.
  return platform === 'win32'
    ? `${later}, or choose Firefox in Cookies once signed in to YouTube there.`
    : `${later}, or choose in Cookies a browser signed in to YouTube.`;
}

function cookiesAdvice(
  failure: Extract<DownloadFailure, { kind: 'cookies' }>,
  platform: NodeJS.Platform,
): string {
  const browser = BROWSER_NAMES[failure.browser];
  if (failure.issue === 'missing') {
    return 'Choose in Cookies a browser you use.';
  }
  if (failure.browser === 'firefox') {
    return 'Choose another browser in Cookies.';
  }
  if (failure.issue !== 'locked') {
    return 'Choose Firefox in Cookies.';
  }
  // Closing the browser is not enough for those that also encrypt their cookies for themselves.
  return cookiesReadable(failure.browser, platform)
    ? `Close ${browser}, or choose Firefox in Cookies.`
    : `Choose Firefox in Cookies: on Windows, ${browser} also encrypts its cookies in a way yt-dlp cannot read, even once it is closed.`;
}

/**
 * What yt-dlp ends its errors with, for someone at its command line: its options to sign in
 * ("Use --cookies-from-browser or --cookies for the authentication. See …", "Use --cookies,
 * --cookies-from-browser, --username and --password… to provide account credentials"), a page of
 * its wiki or of its issues ("See  https://…  for more info"), or where to report a bug ("; please
 * report this issue on  https://…"). Up to the end of the message.
 */
const ADVICE =
  /\s*(?:;\s*please report this issue\b|Use --(?:cookies|username)\b|(?:Also s|S)ee\s+https?:\/\/|For more information, refer to\s+https?:\/\/).*$/s;

/** yt-dlp's words without that advice: the message goes on with what to do in Video Tool. */
function withoutAdvice(message: string): string {
  return message.replace(ADVICE, '');
}

/** `text`, ending as a sentence does. */
function sentence(text: string): string {
  return /[.!?…]$/.test(text) ? text : `${text}.`;
}

function withoutPeriod(text: string): string {
  return text.replace(/\.$/, '');
}
