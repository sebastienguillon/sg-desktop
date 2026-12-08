import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { Readable } from 'node:stream';

/** Inclusive byte offsets. */
export interface ByteRange {
  readonly start: number;
  readonly end: number;
}

export interface FileResponseOptions {
  /** HTTP method (`'GET'` or `'HEAD'`). `HEAD` returns all headers with a `null` body and opens no read stream. */
  readonly method?: string;
  /** Cancellation signal from `request.signal`; aborts before opening or closes the open file stream. */
  readonly signal?: AbortSignal;
  /** Additional response headers (such as `Cache-Control`). */
  readonly headers?: Readonly<Record<string, string>>;
}

/**
 * Reads a `Range` header against a resource of `size` bytes. `null` means the header is ignored and
 * the whole resource served: absent, malformed, or several ranges, which media elements never ask for.
 */
export function parseRange(
  header: string | null,
  size: number,
): ByteRange | 'unsatisfiable' | null {
  const match = header === null ? null : /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!match) {
    return null;
  }
  const [, first = '', last = ''] = match;
  if (first === '') {
    // A suffix: the last N bytes.
    if (last === '') {
      return null;
    }
    const length = Number(last);
    return length === 0 || size === 0
      ? 'unsatisfiable'
      : { start: Math.max(0, size - length), end: size - 1 };
  }
  const start = Number(first);
  if (start >= size) {
    return 'unsatisfiable';
  }
  const end = last === '' ? size - 1 : Math.min(Number(last), size - 1);
  return end < start ? null : { start, end };
}

/**
 * Serves a local regular file, answering byte ranges with `206 Partial Content` so that a media
 * element can seek without reading from the start. `net.fetch` ignores `Range` on `file:` URLs,
 * hence this. Supports `HEAD` requests without reading the file body, verifies `stats.isFile()`,
 * and honors `options.signal` cancellation.
 */
export async function fileResponse(
  file: string,
  range: string | null,
  contentType: string,
  options: FileResponseOptions = {},
): Promise<Response> {
  if (isAborted(options.signal)) {
    return new Response(null, { status: 499 });
  }
  let size: number;
  try {
    const stats = await stat(file);
    if (!stats.isFile()) {
      return new Response(null, { status: 404 });
    }
    size = stats.size;
  } catch {
    return new Response(null, { status: 404 });
  }
  if (isAborted(options.signal)) {
    return new Response(null, { status: 499 });
  }
  const bounds = parseRange(range, size);
  if (bounds === 'unsatisfiable') {
    return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${size}` } });
  }
  const isHead = options.method?.toUpperCase() === 'HEAD';
  const headers: Record<string, string> = {
    ...options.headers,
    'Content-Type': contentType,
    'Accept-Ranges': 'bytes',
  };
  if (bounds === null) {
    return new Response(
      isHead || size === 0 ? null : read(file, { start: 0, end: size - 1 }, options.signal),
      {
        headers: { ...headers, 'Content-Length': String(size) },
      },
    );
  }
  return new Response(isHead ? null : read(file, bounds, options.signal), {
    status: 206,
    headers: {
      ...headers,
      'Content-Length': String(bounds.end - bounds.start + 1),
      'Content-Range': `bytes ${bounds.start}-${bounds.end}/${size}`,
    },
  });
}

function isAborted(signal: AbortSignal | undefined): boolean {
  return signal?.aborted === true;
}

/** Streams the bytes; canceling the response or aborting `signal` closes the file descriptor. */
function read(
  file: string,
  { start, end }: ByteRange,
  signal?: AbortSignal,
): ReadableStream<Uint8Array> {
  const stream = createReadStream(file, { start, end });
  if (signal !== undefined) {
    const onAbort = (): void => {
      stream.destroy();
    };
    if (signal.aborted) {
      stream.destroy();
    } else {
      signal.addEventListener('abort', onAbort, { once: true });
      stream.once('close', () => {
        signal.removeEventListener('abort', onAbort);
      });
    }
  }
  return Readable.toWeb(stream) as ReadableStream<Uint8Array>;
}
