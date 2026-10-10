import type { ErrorCode } from '@saarathi/protocol';

/** Throw from an intent handler to end the task with `task.error`. `message` must be speakable. */
export class TaskError extends Error {
  constructor(
    readonly code: ErrorCode,
    message: string,
    readonly retryable = false,
  ) {
    super(message);
  }
}
