import { browser } from 'wxt/browser';

type Level = 'debug' | 'info' | 'warn' | 'error';

export interface LogEntry {
  ts: number;
  level: Level;
  msg: string;
  taskId?: string;
  stage?: string;
  /** Milliseconds since the task started. */
  ms?: number;
  [field: string]: unknown;
}

const KEY = 'logs';
export const LOG_LIMIT = 500;

/** Only set in the background (content scripts can't use storage.session). */
let ring: LogEntry[] | undefined;
let flush: ReturnType<typeof setTimeout> | undefined;

/** Background only: keep the last LOG_LIMIT entries in chrome.storage.session, surviving worker restarts. */
export async function persistLogs(): Promise<void> {
  ring = [];
  const { [KEY]: saved } = await browser.storage.session.get(KEY);
  ring = [...(Array.isArray(saved) ? (saved as LogEntry[]) : []), ...ring].slice(-LOG_LIMIT);
}

export async function readLogs(): Promise<LogEntry[]> {
  const { [KEY]: saved } = await browser.storage.session.get(KEY);
  return Array.isArray(saved) ? (saved as LogEntry[]) : [];
}

/** Structured log: console with a [Saarathi] prefix, plus the ring buffer when persisting. */
export function log(level: Level, msg: string, fields: Omit<Partial<LogEntry>, 'level' | 'msg'> = {}): void {
  const entry: LogEntry = { ts: Date.now(), level, msg, ...fields };
  (level === 'debug' ? console.debug : console[level])('[Saarathi]', msg, entry);
  if (!ring) return;
  ring.push(entry);
  if (ring.length > LOG_LIMIT) ring.splice(0, ring.length - LOG_LIMIT);
  flush ??= setTimeout(() => {
    flush = undefined;
    void browser.storage.session.set({ [KEY]: ring });
  }, 250);
}
