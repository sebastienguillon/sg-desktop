import { describe, expect, it, vi } from 'vitest';
import type { SystemEncodingOptions } from './output-encoding';
import { LineDecoder, systemEncoding } from './output-encoding';

type Exec = NonNullable<SystemEncodingOptions['exec']>;

const utf8 = (text: string): Buffer => Buffer.from(text, 'utf8');
/** One byte per character, as in code page 1252: `\x92` is its `’`, `\xe9` its `é`. */
const ansi = (text: string): Buffer => Buffer.from(text, 'latin1');

/** What the decoder reads from `bytes`, fed in chunks of `size` bytes. */
function read(decoder: LineDecoder, bytes: Uint8Array, size: number): string {
  let text = '';
  for (let index = 0; index < bytes.length; index += size) {
    text += decoder.push(bytes.subarray(index, index + size));
  }
  return text + decoder.end();
}

describe('LineDecoder', () => {
  it('reads UTF-8, however the chunks split its lines and its characters', () => {
    const text = [
      "ERROR: [generic] 'you’re-é-日本' is not a valid URL",
      'WARNING: [generic] 🎬 Vidéo: Falling back on generic information extractor',
      '',
      'a last line without a line break',
    ].join('\r\n');
    const bytes = utf8(text);
    for (const size of [1, 2, 3, 5, 64, bytes.length]) {
      expect(read(new LineDecoder(null), bytes, size)).toBe(text);
      expect(read(new LineDecoder('windows-1252'), bytes, size)).toBe(text);
    }
  });

  it('gives whole lines only, with their line breaks', () => {
    const decoder = new LineDecoder(null);
    expect(decoder.push(utf8('you'))).toBe('');
    // “’” takes three bytes: two now, the third with what follows.
    expect(decoder.push(Uint8Array.of(0xe2, 0x80))).toBe('');
    expect(decoder.push(new Uint8Array())).toBe('');
    expect(decoder.push(Buffer.concat([Uint8Array.of(0x99), utf8('re\r\nnot ')]))).toBe(
      'you’re\r\n',
    );
    expect(decoder.push(utf8('a bot\nand\n\nmore'))).toBe('not a bot\nand\n\n');
    expect(decoder.end()).toBe('more');
    expect(decoder.end()).toBe('');
  });

  it('reads a line that is not UTF-8 in the system encoding, and the others in UTF-8', () => {
    // As yt-dlp.exe 2026.11.23 writes them on Windows, in Western Europe, asked for UTF-8: its own
    // lines in UTF-8, the ones Python writes in code page 1252, with escapes for what it lacks.
    const bytes = Buffer.concat([
      utf8('WARNING: [generic] Vidéo ’ 日本: Falling back on generic information extractor\n'),
      ansi(
        'yt-dlp.exe: error: invalid default output template "C:\\Vid\xe9os \x92 \\u65e5\\u672c\\%(title)z.%(ext)s"\r\n',
      ),
      utf8("ERROR: [generic] 'you’re-é-日本' is not a valid URL\n"),
      ansi('LookupError: unknown encoding: no-such-\xe9'),
    ]);
    const text = [
      'WARNING: [generic] Vidéo ’ 日本: Falling back on generic information extractor\n',
      'yt-dlp.exe: error: invalid default output template "C:\\Vidéos ’ \\u65e5\\u672c\\%(title)z.%(ext)s"\r\n',
      "ERROR: [generic] 'you’re-é-日本' is not a valid URL\n",
      'LookupError: unknown encoding: no-such-é',
    ].join('');
    for (let size = 1; size <= bytes.length; size++) {
      expect(read(new LineDecoder('windows-1252'), bytes, size)).toBe(text);
    }
  });

  it('reads the code pages of East Asian languages, whose characters take two bytes', () => {
    // “日本” then “é” as an escape, in code page 932; “中文” in 936.
    const japanese = Uint8Array.of(0x93, 0xfa, 0x96, 0x7b, 0x20, 0x5c, 0x78, 0x65, 0x39, 0x0a);
    const chinese = Uint8Array.of(0xd6, 0xd0, 0xce, 0xc4, 0x0d, 0x0a);
    for (const size of [1, 2, 3, 10]) {
      expect(read(new LineDecoder('shift_jis'), japanese, size)).toBe('日本 \\xe9\n');
      expect(read(new LineDecoder('gbk'), chinese, size)).toBe('中文\r\n');
    }
  });

  it('replaces what is not UTF-8 when it has no other encoding, or one it does not know', () => {
    const bytes = Buffer.concat([ansi('you\x92re\n'), utf8('é\n'), ansi('Vid\xe9os')]);
    for (const encoding of [null, 'no-such-encoding']) {
      for (const size of [1, 4, bytes.length]) {
        expect(read(new LineDecoder(encoding), bytes, size)).toBe('you\uFFFDre\né\nVid\uFFFDos');
      }
    }
  });

  it('keeps a byte order mark as the character it is', () => {
    expect(read(new LineDecoder('windows-1252'), utf8('\uFEFFa\n\uFEFFb'), 3)).toBe(
      '\uFEFFa\n\uFEFFb',
    );
  });
});

describe('systemEncoding', () => {
  /** What `reg query … /v ACP` prints for that code page. */
  const regOutput = (codePage: string): string =>
    [
      '',
      'HKEY_LOCAL_MACHINE\\SYSTEM\\CurrentControlSet\\Control\\Nls\\CodePage',
      `    ACP    REG_SZ    ${codePage}`,
      '',
      '',
    ].join('\r\n');

  it('reads the code page of Windows in the registry, with its own reg', async () => {
    const exec = vi.fn<Exec>(() => Promise.resolve(regOutput('1252')));
    await expect(systemEncoding({ platform: 'win32', exec })).resolves.toBe('windows-1252');
    expect(exec).toHaveBeenCalledTimes(1);
    expect(exec).toHaveBeenCalledWith(
      expect.stringMatching(/^[A-Za-z]:\\.*\\System32\\reg\.exe$/),
      ['query', 'HKLM\\SYSTEM\\CurrentControlSet\\Control\\Nls\\CodePage', '/v', 'ACP'],
      expect.any(Number),
    );
  });

  it('names each code page as TextDecoder does', async () => {
    const encodings: Record<string, string> = {
      '874': 'windows-874',
      '932': 'shift_jis',
      '936': 'gbk',
      '949': 'euc-kr',
      '950': 'big5',
      '1250': 'windows-1250',
      '1251': 'windows-1251',
      '1252': 'windows-1252',
      '1253': 'windows-1253',
      '1254': 'windows-1254',
      '1255': 'windows-1255',
      '1256': 'windows-1256',
      '1257': 'windows-1257',
      '1258': 'windows-1258',
    };
    for (const [codePage, encoding] of Object.entries(encodings)) {
      const exec = () => Promise.resolve(regOutput(codePage));
      await expect(systemEncoding({ platform: 'win32', exec })).resolves.toBe(encoding);
      expect(new TextDecoder(encoding).encoding).toBe(encoding);
    }
  });

  it('has none when the code page is UTF-8, one TextDecoder does not know, or cannot be read', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      const outputs = [
        regOutput('65001'),
        // Korean (Johab), then one of the code pages of the console, which is not this one.
        regOutput('1361'),
        regOutput('850'),
        regOutput('0'),
        regOutput(''),
        'ERROR: The system was unable to find the specified registry key or value.\r\n',
        '',
      ];
      for (const output of outputs) {
        const exec = () => Promise.resolve(output);
        await expect(systemEncoding({ platform: 'win32', exec })).resolves.toBeNull();
      }
      const exec = () => Promise.reject(new Error('spawn reg.exe ENOENT'));
      await expect(systemEncoding({ platform: 'win32', exec })).resolves.toBeNull();
    } finally {
      warn.mockRestore();
    }
  });

  it('has none on macOS and Linux, and runs nothing there', async () => {
    const exec = vi.fn<Exec>(() => Promise.resolve(regOutput('1252')));
    await expect(systemEncoding({ platform: 'darwin', exec })).resolves.toBeNull();
    await expect(systemEncoding({ platform: 'linux', exec })).resolves.toBeNull();
    expect(exec).not.toHaveBeenCalled();
  });

  it.skipIf(process.platform !== 'win32')(
    'reads the code page of this Windows without a failure: UTF-8, or an encoding TextDecoder knows',
    async () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      try {
        const encoding = await systemEncoding();
        expect(encoding === null ? null : new TextDecoder(encoding).encoding).toBe(encoding);
        // Every failure is logged: `null` without one is a code page that is UTF-8 itself.
        expect(warn).not.toHaveBeenCalled();
      } finally {
        warn.mockRestore();
      }
    },
  );
});
