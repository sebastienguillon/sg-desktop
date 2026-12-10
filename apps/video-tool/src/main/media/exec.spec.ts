import { describe, expect, it } from 'vitest';
import { streamToolLines, ToolError } from './exec';

describe('streamToolLines', () => {
  it('streams LF and CRLF lines across arbitrary chunk boundaries, including a final unterminated line', async () => {
    const lines: string[] = [];
    const script = [
      "process.stdout.write('alpha');",
      "setTimeout(() => process.stdout.write(',1\\r\\nbeta,2\\ngamma'), 5);",
      "setTimeout(() => process.stdout.write(',3'), 10);",
    ].join('');
    await streamToolLines(process.execPath, ['-e', script], { timeoutMs: 10_000 }, (line) => {
      lines.push(line);
    });
    expect(lines).toEqual(['alpha,1', 'beta,2', 'gamma,3']);
  });

  it('rejects immediately when already aborted, and stops a running child on abort', async () => {
    const preAborted = new AbortController();
    preAborted.abort();
    await expect(
      streamToolLines(
        process.execPath,
        ['-e', 'process.stdout.write("hi\\n")'],
        { timeoutMs: 10_000, signal: preAborted.signal },
        () => undefined,
      ),
    ).rejects.toBeInstanceOf(ToolError);

    const running = new AbortController();
    const promise = streamToolLines(
      process.execPath,
      ['-e', 'process.stdout.write("ready\\n"); setInterval(() => {}, 1000);'],
      { timeoutMs: 10_000, signal: running.signal },
      () => {
        running.abort();
      },
    );
    await expect(promise).rejects.toThrow('The operation was aborted');
  });

  it('rejects with bounded stderr when the tool exits with an error', async () => {
    const error = await streamToolLines(
      process.execPath,
      ['-e', "process.stderr.write('x'.repeat(100000) + 'TAIL', () => { process.exit(2); });"],
      { timeoutMs: 10_000 },
      () => undefined,
    ).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(ToolError);
    expect((error as ToolError).stderr.endsWith('TAIL')).toBe(true);
    expect((error as ToolError).stderr.length).toBeLessThanOrEqual(64 * 1024);
  });

  it('kills the tool and rejects when the line callback throws', async () => {
    const promise = streamToolLines(
      process.execPath,
      ['-e', 'process.stdout.write("boom\\n"); setInterval(() => {}, 1000);'],
      { timeoutMs: 10_000 },
      () => {
        throw new Error('bad line');
      },
    );
    await expect(promise).rejects.toThrow('bad line');
  });
});
