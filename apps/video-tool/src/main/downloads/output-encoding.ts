import { createLogger, errorMessage } from '@sg/electron-kit/shared';
import { isUtf8 } from 'node:buffer';
import path from 'node:path';
import { TextDecoder } from 'node:util';
import { execTool } from '../media/exec';

const log = createLogger('output-encoding');

const LINE_FEED = 0x0a;

/** What is not UTF-8 becomes U+FFFD. A byte order mark is a character like any other. */
const UTF_8 = new TextDecoder('utf-8', { ignoreBOM: true });

/**
 * Reads as text what yt-dlp writes to a pipe, a line at a time, each line in the encoding it is in:
 * UTF-8 when it is valid UTF-8, else `encoding`, the system's own (see `systemEncoding`). Without
 * one, what is not UTF-8 becomes U+FFFD.
 *
 * One stream mixes both. yt-dlp's release executables carry their own Python, which, since
 * 2024.07, ignores the `PYTHON*` variables and writes to a pipe in the system's encoding: on
 * Windows its ANSI code page, 1252 in Western Europe, where `’` is the byte 0x92, which is not
 * UTF-8. Asked for UTF-8 (`machineArgs`), yt-dlp writes its errors and warnings in it, all but a
 * few (the entries of a cookie file it skips), but Python goes on writing its own lines (an option
 * it refuses, an error it raises while starting) in the code page, with an escape (`\u65e5`) for
 * each character the code page lacks. The escapes stay as they are: nothing tells one from the
 * backslashes of a Windows path (`C:\x86`).
 *
 * Chunks may split a line, or a character, anywhere: only whole lines are read. A line ends at a
 * line feed, a byte that is part of no other character in UTF-8 nor in any of these code pages.
 *
 * Nothing tells a line in the code page from UTF-8 when its bytes happen to be valid UTF-8: it is
 * then read as UTF-8, wrongly. It takes every character of the line that is not ASCII: in Western
 * Europe, a capital with an accent right before a symbol (`É™`); more often in Chinese and Korean.
 */
export class LineDecoder {
  private readonly fallback: TextDecoder;
  /** The chunks of the line that is not complete yet. */
  private pending: Uint8Array[] = [];

  constructor(encoding: string | null) {
    this.fallback = (encoding === null ? null : decoderOf(encoding)) ?? UTF_8;
  }

  /**
   * Feeds a chunk; returns the lines it completed, with their line breaks. The chunk is kept, not
   * copied, until its last line is complete: it must not be written to meanwhile.
   */
  push(chunk: Uint8Array): string {
    const end = chunk.lastIndexOf(LINE_FEED);
    if (end === -1) {
      this.pending.push(chunk);
      return '';
    }
    const lines = Buffer.concat([...this.pending, chunk.subarray(0, end + 1)]);
    this.pending = end + 1 === chunk.length ? [] : [chunk.subarray(end + 1)];
    return this.decode(lines);
  }

  /** The output ended: its last line, should it lack a line break. */
  end(): string {
    const last = Buffer.concat(this.pending);
    this.pending = [];
    return this.decode(last);
  }

  private decode(lines: Uint8Array): string {
    // Nearly always: all of it is UTF-8.
    if (isUtf8(lines)) {
      return UTF_8.decode(lines);
    }
    let text = '';
    for (let start = 0; start < lines.length;) {
      const lineFeed = lines.indexOf(LINE_FEED, start);
      const next = lineFeed === -1 ? lines.length : lineFeed + 1;
      const line = lines.subarray(start, next);
      text += (isUtf8(line) ? UTF_8 : this.fallback).decode(line);
      start = next;
    }
    return text;
  }
}

/** A decoder for that encoding; `null` when this `TextDecoder` does not know it. */
function decoderOf(encoding: string): TextDecoder | null {
  try {
    return new TextDecoder(encoding, { ignoreBOM: true });
  } catch {
    return null;
  }
}

/** Windows' own `reg`, never one found on the PATH. */
const REG = path.win32.join(process.env['SystemRoot'] ?? 'C:\\Windows', 'System32', 'reg.exe');
/** Where Windows keeps its code pages; `ACP` is the ANSI one, which Python writes to a pipe in. */
const CODE_PAGES_KEY = 'HKLM\\SYSTEM\\CurrentControlSet\\Control\\Nls\\CodePage';
const REG_TIMEOUT_MS = 10_000;
const UTF_8_CODE_PAGE = 65001;

/** The `TextDecoder` encodings of the Windows code pages whose characters may take two bytes. */
const EAST_ASIAN_ENCODINGS: Readonly<Record<number, string>> = {
  932: 'shift_jis',
  936: 'gbk',
  949: 'euc-kr',
  950: 'big5',
};

export interface SystemEncodingOptions {
  /** Replaced in tests. */
  readonly platform?: NodeJS.Platform;
  /** Runs `reg` to completion, resolving to its standard output; replaced in tests. */
  readonly exec?: (file: string, args: readonly string[], timeoutMs: number) => Promise<string>;
}

/**
 * The encoding yt-dlp writes to a pipe in when it does not write UTF-8, as a `TextDecoder` label
 * (see `LineDecoder`): on Windows, the system's ANSI code page (`windows-1252` in Western Europe,
 * `shift_jis` in Japan), which `reg` reads in the registry. `null` when there is none to fall back
 * on: the code page is UTF-8 itself, cannot be read, or is one `TextDecoder` does not know; and on
 * macOS and Linux, where it is UTF-8 but for the rare system set otherwise. Never rejects: failures
 * are logged.
 */
export async function systemEncoding(options: SystemEncodingOptions = {}): Promise<string | null> {
  if ((options.platform ?? process.platform) !== 'win32') {
    return null;
  }
  const exec =
    options.exec ??
    (async (file, args, timeoutMs) =>
      (await execTool(file, args, { timeoutMs })).stdout.toString('latin1'));
  let output: string;
  try {
    output = await exec(REG, ['query', CODE_PAGES_KEY, '/v', 'ACP'], REG_TIMEOUT_MS);
  } catch (error) {
    log.warn('Cannot read the system code page:', errorMessage(error));
    return null;
  }
  // `    ACP    REG_SZ    1252`: neither the name nor the type follows the system's language.
  const codePage = Number(/^\s*ACP\s+REG_SZ\s+(\d+)\s*$/im.exec(output)?.[1] ?? Number.NaN);
  if (!Number.isSafeInteger(codePage)) {
    log.warn('Cannot read the system code page: reg did not print it.');
    return null;
  }
  if (codePage === UTF_8_CODE_PAGE) {
    return null;
  }
  const encoding = encodingOf(codePage);
  if (encoding === null || decoderOf(encoding) === null) {
    log.warn(`Cannot read text in the system code page, ${String(codePage)}.`);
    return null;
  }
  return encoding;
}

/** The `TextDecoder` label of a Windows code page; `null` when it has none. */
function encodingOf(codePage: number): string | null {
  // Thai, then Central European to Vietnamese: one byte per character.
  if (codePage === 874 || (codePage >= 1250 && codePage <= 1258)) {
    return `windows-${String(codePage)}`;
  }
  return EAST_ASIAN_ENCODINGS[codePage] ?? null;
}
