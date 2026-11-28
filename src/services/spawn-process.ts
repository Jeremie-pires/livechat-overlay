import { spawn } from 'node:child_process';

// Only the end of stderr is kept: yt-dlp and ffprobe print the reason of a failure last.
const STDERR_TAIL_CHARS = 4096;

export interface ProcessResult<T> {
  value: T | null;
  // Last non-empty stderr line, or the reason the process did not run to completion.
  failure?: string;
  timedOut?: boolean;
}

export function lastStderrLine(stderr: string): string | undefined {
  const lines = stderr
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  // yt-dlp prints warnings before the error: prefer the last ERROR line.
  const errorLines = lines.filter((line) => line.startsWith('ERROR'));
  return errorLines.length > 0 ? errorLines[errorLines.length - 1] : lines[lines.length - 1];
}

export function runProcess<T>(
  command: string,
  args: string[],
  timeoutMs: number,
  onOutput: (stdout: string) => T | null,
): Promise<ProcessResult<T>> {
  return new Promise((resolve) => {
    let settled = false;
    const settle = (result: ProcessResult<T>) => {
      if (settled) return;
      settled = true;
      resolve(result);
    };

    let proc: ReturnType<typeof spawn>;
    try {
      proc = spawn(command, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    } catch (error) {
      settle({ value: null, failure: error instanceof Error ? error.message : String(error) });
      return;
    }

    let stdout = '';
    let stderr = '';
    proc.stdout?.on('data', (chunk: Buffer) => {
      stdout += chunk.toString('utf-8');
    });
    proc.stderr?.on('data', (chunk: Buffer) => {
      stderr = (stderr + chunk.toString('utf-8')).slice(-STDERR_TAIL_CHARS);
    });

    const timer = setTimeout(() => {
      proc.kill('SIGKILL');
      settle({ value: null, failure: `timed out after ${timeoutMs} ms`, timedOut: true });
    }, timeoutMs);

    proc.on('close', (code) => {
      clearTimeout(timer);
      // Non-zero exit: still try to parse stdout — yt-dlp exits 1 when it
      // cannot write back the cookie jar (read-only mount) even after a
      // successful extraction. If onOutput returns a valid result we keep it.
      const value = code === 0 || stdout.length > 0 ? onOutput(stdout) : null;
      settle(value === null ? { value, failure: lastStderrLine(stderr) ?? `exit code ${code}` } : { value });
    });

    proc.on('error', (error) => {
      clearTimeout(timer);
      settle({ value: null, failure: error.message });
    });
  });
}
