import {
  extensionMessage,
  type ErrorCode,
  type ExtensionMessage,
  type Intent,
  type IntentName,
  type Stage,
  type TaskResultPayload,
} from '@saarathi/protocol';
import { TaskError } from './events';
import { log } from './logger';

export interface TaskContext {
  readonly taskId: string;
  /** Aborted on cancel/supersede. Check it (or pass it on) at every await. */
  readonly signal: AbortSignal;
  progress(stage: Stage, message: string, pct?: number): void;
}

export type IntentHandler<N extends IntentName = IntentName> = (
  intent: Extract<Intent, { name: N }>,
  ctx: TaskContext,
) => Promise<TaskResultPayload>;
export type IntentHandlers = { [N in IntentName]?: IntentHandler<N> };

type Emit = (msg: ExtensionMessage) => void;

interface Running {
  taskId: string;
  controller: AbortController;
  emit: Emit;
  stage?: Stage;
  done: boolean;
}

/**
 * One active task at a time. Guarantees each task gets `task.ack` and then exactly one
 * terminal `task.result` or `task.error`, even if the handler keeps running after a cancel.
 */
export function createTaskRunner(handlers: IntentHandlers, onChange: () => void) {
  let active: Running | undefined;

  function finish(task: Running, msg: ExtensionMessage) {
    if (task.done) return;
    task.done = true;
    task.controller.abort();
    task.emit(msg);
    if (active === task) {
      active = undefined;
      onChange();
    }
  }

  function fail(task: Running, code: ErrorCode, reason: string, retryable = false) {
    const stage = task.stage;
    finish(
      task,
      extensionMessage('task.error', { code, reason, retryable, ...(stage && { stage }) }, task.taskId),
    );
  }

  return {
    get activeTaskId(): string | undefined {
      return active?.taskId;
    },

    async start(taskId: string, intent: Intent, emit: Emit): Promise<void> {
      if (active) fail(active, 'CANCELLED', 'superseded');
      const task: Running = { taskId, controller: new AbortController(), emit, done: false };
      active = task;
      onChange();
      emit(extensionMessage('task.ack', { intent }, taskId));

      const handler = handlers[intent.name] as IntentHandler | undefined;
      if (!handler) return fail(task, 'UNSUPPORTED_INTENT', `I can't do ${intent.name} yet.`);

      const ctx: TaskContext = {
        taskId,
        signal: task.controller.signal,
        progress(stage, message, pct) {
          if (task.done) return;
          task.stage = stage;
          emit(
            extensionMessage('task.progress', { stage, message, ...(pct !== undefined && { pct }) }, taskId),
          );
        },
      };
      try {
        finish(task, extensionMessage('task.result', await handler(intent, ctx), taskId));
      } catch (e) {
        if (task.done) return; // cancelled/superseded: the terminal error was already sent
        if (e instanceof TaskError) return fail(task, e.code, e.message, e.retryable);
        log('error', 'intent handler crashed', { taskId, error: String(e) });
        fail(task, 'INTERNAL', 'Something went wrong inside Saarathi.', true);
      }
    },

    /** Cancel the active task (only if it matches `taskId`, when given). */
    cancel(taskId?: string): void {
      if (active && (taskId === undefined || active.taskId === taskId)) fail(active, 'CANCELLED', 'Stopped.');
    },
  };
}

export type TaskRunner = ReturnType<typeof createTaskRunner>;
