import { appendFileSync, mkdirSync, renameSync, statSync } from 'node:fs';
import path from 'node:path';

// Connection timeline that users can send back when something goes wrong.
// Never pass tokens to these functions; redactSecrets is only a safety net for URLs inside error messages.

export type LogLevel = 'INFO' | 'WARN' | 'ERROR';

export const LOG_FILE_NAME = 'main.log';
export const OLD_LOG_FILE_NAME = 'main.old.log';
const DEFAULT_MAX_BYTES = 1_000_000;

let logFile: string | null = null;
let maxBytes = DEFAULT_MAX_BYTES;
let currentBytes = 0;

// Electron load errors quote the overlay URL, which carries the client token as a query parameter.
export function redactSecrets(text: string): string {
  return text.replaceAll(/([?&]token=)[^&\s'"]+/gi, '$1***');
}

export function formatLogLine(level: LogLevel, message: string, date: Date = new Date()): string {
  return `${date.toISOString()} ${level.padEnd(5)} ${redactSecrets(message).replaceAll(/\r?\n/g, ' ')}\n`;
}

export function initLogger(dir: string, limitBytes: number = DEFAULT_MAX_BYTES): void {
  mkdirSync(dir, { recursive: true });
  logFile = path.join(dir, LOG_FILE_NAME);
  maxBytes = limitBytes;
  try {
    currentBytes = statSync(logFile).size;
  } catch {
    currentBytes = 0;
  }
}

// Keeps one previous file: main.log + main.old.log never exceed twice the limit.
function rotate(file: string): void {
  try {
    renameSync(file, path.join(path.dirname(file), OLD_LOG_FILE_NAME));
  } catch {
    // Nothing to rotate yet, or the file is locked: keep appending.
  }
  currentBytes = 0;
}

function write(level: LogLevel, message: string): void {
  const line = formatLogLine(level, message);
  if (level === 'ERROR') console.error(line.trimEnd());
  else console.info(line.trimEnd());
  if (!logFile) return;
  const size = Buffer.byteLength(line);
  if (currentBytes + size > maxBytes) rotate(logFile);
  try {
    appendFileSync(logFile, line);
    currentBytes += size;
  } catch {
    // A full disk or a locked file must never break the app.
  }
}

export const log = {
  info: (message: string) => write('INFO', message),
  warn: (message: string) => write('WARN', message),
  error: (message: string) => write('ERROR', message),
};
