import { beforeEach, describe, expect, it, vi } from 'vitest';

const { runProcess } = vi.hoisted(() => ({ runProcess: vi.fn() }));

vi.mock('../../services/spawn-process', () => ({ runProcess }));
vi.mock('../../services/env', () => ({ env: { YTDLP_PATH: 'yt-dlp' } }));
vi.mock('../../services/cookies-parser', () => ({ parseCookiesForDomain: vi.fn().mockResolvedValue(null) }));
vi.mock('node:fs/promises', () => ({
  copyFile: vi.fn().mockResolvedValue(undefined),
  rm: vi.fn().mockResolvedValue(undefined),
}));

import { extractAudioUrl, extractVideoUrl, YtdlpGeoBlockedError } from '../../services/ytdlp';

const RESULT = { url: 'https://cdn.example.com/a.m4a', headers: {}, duration: 19 };
const hasCookies = (call: unknown[]) => (call[1] as string[]).includes('--cookies');

beforeEach(() => {
  vi.clearAllMocks();
  (global as Record<string, unknown>).logger = { debug: vi.fn(), info: vi.fn(), warn: vi.fn() };
});

describe('yt-dlp extraction', () => {
  it('runs once when the extraction with cookies succeeds', async () => {
    runProcess.mockResolvedValueOnce({ value: RESULT });

    await expect(extractAudioUrl('https://youtu.be/a', '/cookies.txt')).resolves.toEqual(RESULT);
    expect(runProcess).toHaveBeenCalledTimes(1);
    expect(hasCookies(runProcess.mock.calls[0])).toBe(true);
  });

  it('retries without cookies when the run with cookies fails', async () => {
    runProcess
      .mockResolvedValueOnce({ value: null, failure: 'ERROR: [youtube] a: Sign in to confirm' })
      .mockResolvedValueOnce({ value: RESULT });

    await expect(extractAudioUrl('https://youtu.be/b', '/cookies.txt')).resolves.toEqual(RESULT);
    expect(runProcess).toHaveBeenCalledTimes(2);
    expect(hasCookies(runProcess.mock.calls[1])).toBe(false);
  });

  it('does not retry after a timeout', async () => {
    runProcess.mockResolvedValueOnce({ value: null, failure: 'timed out after 20000 ms', timedOut: true });

    await expect(extractAudioUrl('https://youtu.be/c', '/cookies.txt')).resolves.toBeNull();
    expect(runProcess).toHaveBeenCalledTimes(1);
  });

  it('does not retry without cookies when none were given', async () => {
    runProcess.mockResolvedValueOnce({ value: null, failure: 'ERROR: x' });

    await expect(extractAudioUrl('https://youtu.be/d')).resolves.toBeNull();
    expect(runProcess).toHaveBeenCalledTimes(1);
  });

  it('throws YtdlpGeoBlockedError without retrying when TikTok blocks the region', async () => {
    runProcess.mockResolvedValueOnce({
      value: null,
      failure: 'ERROR: [TikTok] 123: Your IP address is blocked from accessing this post',
    });

    await expect(extractVideoUrl('https://www.tiktok.com/@u/video/123', '/cookies.txt')).rejects.toBeInstanceOf(
      YtdlpGeoBlockedError,
    );
    expect(runProcess).toHaveBeenCalledTimes(1);
  });

  it('enables Deno, then Node, for the JS challenge solver', async () => {
    runProcess.mockResolvedValueOnce({ value: RESULT });

    await extractAudioUrl('https://youtu.be/e');
    const args = runProcess.mock.calls[0][1] as string[];
    const runtimes = args.flatMap((arg, i) => (arg === '--js-runtimes' ? [args[i + 1]] : []));
    expect(runtimes).toEqual(['deno', 'node']);
  });

  it('detects a region block reported by the retry without cookies', async () => {
    runProcess
      .mockResolvedValueOnce({ value: null, failure: 'ERROR: [TikTok] 1: Unable to extract' })
      .mockResolvedValueOnce({
        value: null,
        failure: 'ERROR: [TikTok] 1: Your IP address is blocked from accessing this post',
      });

    await expect(extractVideoUrl('https://www.tiktok.com/@u/video/456', '/cookies.txt')).rejects.toBeInstanceOf(
      YtdlpGeoBlockedError,
    );
  });
});
