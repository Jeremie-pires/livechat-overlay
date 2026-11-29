import { describe, expect, it } from 'vitest';
import { lastStderrLine, runProcess } from '../../services/spawn-process';

const node = process.execPath;
const parseOk = (stdout: string) => (stdout.trim() === 'ok' ? 'ok' : null);

describe('lastStderrLine', () => {
  it('prefers the last ERROR line over later warnings', () => {
    const stderr = 'WARNING: a\nERROR: [TikTok] 1: Your IP address is blocked\nWARNING: b\n';
    expect(lastStderrLine(stderr)).toBe('ERROR: [TikTok] 1: Your IP address is blocked');
  });

  it('falls back to the last non-empty line', () => {
    expect(lastStderrLine('first\r\nServer returned 403 Forbidden\r\n\r\n')).toBe('Server returned 403 Forbidden');
  });

  it('returns undefined for an empty stderr', () => {
    expect(lastStderrLine('')).toBeUndefined();
  });
});

describe('runProcess', () => {
  it('returns the parsed stdout and no failure on success', async () => {
    const result = await runProcess(node, ['-e', 'process.stdout.write("ok")'], 5_000, parseOk);
    expect(result).toEqual({ value: 'ok' });
  });

  it('reports the last stderr line when the process fails', async () => {
    const script = 'console.error("WARNING: x"); console.error("ERROR: blocked"); process.exit(1)';
    const result = await runProcess(node, ['-e', script], 5_000, parseOk);
    expect(result).toEqual({ value: null, failure: 'ERROR: blocked' });
  });

  it('keeps a valid stdout even when the exit code is non-zero', async () => {
    const result = await runProcess(node, ['-e', 'process.stdout.write("ok"); process.exit(1)'], 5_000, parseOk);
    expect(result.value).toBe('ok');
  });

  it('reports the exit code when stderr is empty', async () => {
    const result = await runProcess(node, ['-e', 'process.exit(3)'], 5_000, parseOk);
    expect(result).toEqual({ value: null, failure: 'exit code 3' });
  });

  it('reports a timeout', async () => {
    const result = await runProcess(node, ['-e', 'setTimeout(() => {}, 10_000)'], 200, parseOk);
    expect(result).toMatchObject({ value: null, timedOut: true });
  });

  it('reports a missing binary', async () => {
    const result = await runProcess('/nonexistent/binary-livechat', [], 5_000, parseOk);
    expect(result.value).toBeNull();
    expect(result.failure).toMatch(/ENOENT/);
  });
});
