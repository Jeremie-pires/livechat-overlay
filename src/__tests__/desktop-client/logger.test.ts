import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  formatLogLine,
  initLogger,
  log,
  redactSecrets,
  LOG_FILE_NAME,
  OLD_LOG_FILE_NAME,
} from '../../../desktop-client/src/logger';

describe('redactSecrets', () => {
  it('masks the token query parameter', () => {
    const text = "ERR_CONNECTION_REFUSED loading 'http://host/client?guildId=1&token=abc.def-123&size=960'";
    expect(redactSecrets(text)).toBe(
      "ERR_CONNECTION_REFUSED loading 'http://host/client?guildId=1&token=***&size=960'",
    );
  });

  it('masks a token placed first in the query string', () => {
    expect(redactSecrets('http://host/api?token=secret')).toBe('http://host/api?token=***');
  });

  it('leaves text without a token unchanged', () => {
    expect(redactSecrets('backend connected')).toBe('backend connected');
  });
});

describe('formatLogLine', () => {
  it('prefixes an ISO timestamp and a padded level', () => {
    const date = new Date('2026-11-29T14:02:11.000Z');
    expect(formatLogLine('INFO', 'backend connected', date)).toBe('2026-11-29T14:02:11.000Z INFO  backend connected\n');
  });

  it('keeps one entry per line', () => {
    const line = formatLogLine('ERROR', 'boom\n  at foo\r\n  at bar');
    expect(line.trimEnd()).not.toContain('\n');
  });

  it('redacts tokens', () => {
    expect(formatLogLine('WARN', 'http://h/c?token=xyz')).toContain('token=***');
  });
});

describe('log file', () => {
  let dir: string;

  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), 'livechat-log-'));
    vi.spyOn(console, 'info').mockImplementation(() => undefined);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    rmSync(dir, { recursive: true, force: true });
  });

  it('appends entries to main.log', () => {
    initLogger(dir);
    log.info('first');
    log.warn('second');
    const content = readFileSync(path.join(dir, LOG_FILE_NAME), 'utf-8');
    expect(content).toMatch(/INFO {2}first\n.*WARN {2}second\n$/s);
  });

  it('moves the full file to main.old.log once the limit is reached', () => {
    initLogger(dir, 200);
    for (let i = 0; i < 5; i++) log.info(`entry ${i} ${'x'.repeat(40)}`);
    expect(existsSync(path.join(dir, OLD_LOG_FILE_NAME))).toBe(true);
    const current = readFileSync(path.join(dir, LOG_FILE_NAME), 'utf-8');
    expect(Buffer.byteLength(current)).toBeLessThanOrEqual(200);
    expect(current).toContain('entry 4');
  });
});
