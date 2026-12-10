import { errorMessage } from '@sg/electron-kit/shared';
import { execFile, spawn } from 'node:child_process';

/** Tail of stderr kept when streaming stdout, enough for error reporting without unbounded growth. */
const MAX_STREAM_STDERR_CHARS = 64 * 1024;

export interface ExecOptions {
  /** The process is killed past this delay. */
  readonly timeoutMs: number;
  /** Bytes of stdout kept; the process is killed beyond. */
  readonly maxBuffer?: number;
  readonly signal?: AbortSignal;
  /** Where it runs; the app's own working folder otherwise. */
  readonly cwd?: string;
  /** Variables set over the app's own environment. */
  readonly env?: Readonly<Record<string, string>>;
}

export type StreamOptions = Omit<ExecOptions, 'maxBuffer'>;

export interface ExecResult {
  readonly stdout: Buffer;
  readonly stderr: string;
}

/** A tool that could not start, exited with an error, timed out or was aborted. */
export class ToolError extends Error {
  readonly stderr: string;

  constructor(message: string, stderr: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'ToolError';
    this.stderr = stderr;
  }
}

/**
 * Runs ffmpeg or ffprobe to completion. Arguments go straight to the executable, never through a
 * shell, so paths with spaces, quotes or non-ASCII characters need no escaping.
 */
export function execTool(
  file: string,
  args: readonly string[],
  options: ExecOptions,
): Promise<ExecResult> {
  return new Promise((resolve, reject) => {
    execFile(
      file,
      args,
      {
        encoding: 'buffer',
        windowsHide: true,
        timeout: options.timeoutMs,
        maxBuffer: options.maxBuffer ?? 16 * 1024 * 1024,
        ...(options.signal ? { signal: options.signal } : {}),
        ...(options.cwd === undefined ? {} : { cwd: options.cwd }),
        ...(options.env === undefined ? {} : { env: { ...process.env, ...options.env } }),
      },
      (error, stdout, stderr) => {
        const errors = stderr.toString('utf8');
        if (error) {
          reject(new ToolError(error.message, errors, { cause: error }));
        } else {
          resolve({ stdout, stderr: errors });
        }
      },
    );
  });
}

/**
 * Runs a tool and streams its stdout line by line to `onLine` without buffering the whole output,
 * so packet listings of long videos use constant memory.
 */
export function streamToolLines(
  file: string,
  args: readonly string[],
  options: StreamOptions,
  onLine: (line: string) => void,
): Promise<void> {
  const { signal, timeoutMs } = options;
  if (signal?.aborted === true) {
    return Promise.reject(new ToolError('The operation was aborted', '', { cause: signal.reason }));
  }
  return new Promise((resolve, reject) => {
    const child = spawn(file, args, {
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
      ...(options.cwd === undefined ? {} : { cwd: options.cwd }),
      ...(options.env === undefined ? {} : { env: { ...process.env, ...options.env } }),
    });
    let stderr = '';
    let pending = '';
    let settled = false;
    let aborted = false;
    let timedOut = false;
    let callbackFailure: { readonly error: unknown } | null = null;
    let spawnError: Error | null = null;

    const cleanup = (): void => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
    };
    const finish = (error: unknown): void => {
      if (settled) {
        return;
      }
      settled = true;
      cleanup();
      if (error === null) {
        resolve();
      } else if (error instanceof Error) {
        reject(error);
      } else {
        reject(new ToolError(errorMessage(error), stderr, { cause: error }));
      }
    };
    const onAbort = (): void => {
      aborted = true;
      child.kill();
    };
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill();
    }, timeoutMs);
    signal?.addEventListener('abort', onAbort, { once: true });

    const emitLine = (line: string): { readonly error: unknown } | null => {
      if (callbackFailure !== null || aborted || timedOut) {
        return callbackFailure;
      }
      try {
        onLine(line.endsWith('\r') ? line.slice(0, -1) : line);
        return null;
      } catch (error) {
        callbackFailure = { error };
        child.kill();
        return callbackFailure;
      }
    };

    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      let start = 0;
      for (let nl = chunk.indexOf('\n'); nl !== -1; nl = chunk.indexOf('\n', start)) {
        const piece = chunk.slice(start, nl);
        const line = start === 0 ? pending + piece : piece;
        pending = '';
        emitLine(line);
        start = nl + 1;
      }
      pending += chunk.slice(start);
    });

    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk: string) => {
      stderr += chunk;
      if (stderr.length > MAX_STREAM_STDERR_CHARS) {
        stderr = stderr.slice(-MAX_STREAM_STDERR_CHARS);
      }
    });

    child.on('error', (error) => {
      spawnError = error;
      if (child.pid === undefined) {
        finish(new ToolError(error.message, stderr, { cause: error }));
      }
    });

    child.on('close', (code, exitSignal) => {
      if (callbackFailure !== null) {
        finish(callbackFailure.error);
        return;
      }
      if (aborted) {
        finish(new ToolError('The operation was aborted', stderr, { cause: signal?.reason }));
        return;
      }
      if (timedOut) {
        finish(new ToolError(`Command timed out after ${String(timeoutMs)} ms`, stderr));
        return;
      }
      if (spawnError !== null) {
        finish(new ToolError(spawnError.message, stderr, { cause: spawnError }));
        return;
      }
      if (code !== 0) {
        const ended =
          code !== null ? `exit code ${String(code)}` : `signal ${exitSignal ?? 'unknown'}`;
        finish(new ToolError(`Command failed with ${ended}`, stderr));
        return;
      }
      if (pending !== '') {
        const failed = emitLine(pending);
        pending = '';
        if (failed !== null) {
          finish(failed.error);
          return;
        }
      }
      finish(null);
    });
  });
}
