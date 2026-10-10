import { TaskError } from './events';

/** Abortable delay. Only used as backoff inside waitFor: never as a fixed sleep. */
function backoff(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const onAbort = () => (clearTimeout(t), reject(signal!.reason));
    const t = setTimeout(() => (signal?.removeEventListener('abort', onAbort), resolve()), ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

export interface WaitOptions {
  timeoutMs: number;
  signal?: AbortSignal;
  /** Speakable reason for the TIMEOUT error, e.g. "Amazon took too long to load." */
  timeoutMessage: string;
}

/**
 * Poll `check` (50 ms, backing off to 250 ms) until it returns something truthy, and return it.
 * Throws TaskError TIMEOUT after `timeoutMs`, or the abort reason if `signal` fires.
 */
export async function waitFor<T>(
  check: () => T | Promise<T>,
  { timeoutMs, signal, timeoutMessage }: WaitOptions,
): Promise<NonNullable<T>> {
  const deadline = Date.now() + timeoutMs;
  for (let delay = 50; ; delay = Math.min(delay * 2, 250)) {
    signal?.throwIfAborted();
    const value = await check();
    if (value) return value;
    if (Date.now() + delay > deadline) throw new TaskError('TIMEOUT', timeoutMessage, true);
    await backoff(delay, signal);
  }
}
