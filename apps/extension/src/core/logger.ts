type Level = 'debug' | 'info' | 'warn' | 'error';

/** Structured console log with a [Saarathi] prefix. */
export function log(level: Level, msg: string, fields: Record<string, unknown> = {}): void {
  const out = level === 'debug' ? console.debug : console[level];
  out('[Saarathi]', msg, { ts: Date.now(), ...fields });
}
