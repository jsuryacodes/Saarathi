import {
  extensionMessage,
  type ErrorCode,
  type ExtensionMessage,
  type Intent,
  type IntentName,
  type NeedsUserKind,
  type Stage,
  type TaskResultPayload,
} from '@saarathi/protocol';
import { TIMEOUTS } from '../config';
import { TaskError } from './events';
import { log } from './logger';

export interface Question {
  kind: NeedsUserKind;
  prompt: string;
  details?: Record<string, unknown>;
  options?: string[];
  timeoutMs: number;
}

export interface Answer {
  confirmed?: boolean;
  value?: string;
}

export interface TaskContext {
  readonly taskId: string;
  /** Aborted on cancel/supersede/timeout. Check it (or pass it on) at every await. */
  readonly signal: AbortSignal;
  /** Tab of the website that started the task, to hand focus back after a sign-in/CAPTCHA handoff. */
  readonly ownerTabId?: number;
  progress(stage: Stage, message: string, pct?: number): void;
  /**
   * Emit task.needs_user and wait for the task.user_response with the same requestId (single-use).
   * Rejects with USER_TIMEOUT after `timeoutMs`, on cancel, or when `withdraw` aborts.
   * The task's overall time limit is paused meanwhile.
   */
  askUser(q: Question, withdraw?: AbortSignal): Promise<Answer>;
}

export type IntentHandler<N extends IntentName = IntentName> = (
  intent: Extract<Intent, { name: N }>,
  ctx: TaskContext,
) => Promise<TaskResultPayload>;
export type IntentHandlers = { [N in IntentName]?: IntentHandler<N> };

type Emit = (msg: ExtensionMessage) => void;

interface Running {
  taskId: string;
  intent: IntentName;
  controller: AbortController;
  emit: Emit;
  startedAt: number;
  stage?: Stage;
  done: boolean;
  lastProgressAt: number;
  pending?: { requestId: string; answer: (a: Answer) => void };
  /** Overall time limit, paused while waiting for the user. */
  budgetMs: number;
  budgetFrom: number;
  budgetTimer?: ReturnType<typeof setTimeout>;
  heartbeat?: ReturnType<typeof setInterval>;
}

export interface RunnerOptions {
  /** Overall limit per intent (ms), excluding time spent waiting for the user. */
  limits?: Partial<Record<IntentName, number>>;
  heartbeatMs?: number;
}

export const STILL_WORKING = 'Still working on it.';

/**
 * One active task at a time. Guarantees each task gets `task.ack` and then exactly one
 * terminal `task.result` or `task.error`, even if the handler keeps running after a cancel.
 */
export function createTaskRunner(handlers: IntentHandlers, onChange: () => void, opts: RunnerOptions = {}) {
  const limits = { ...TIMEOUTS.task, ...opts.limits };
  const heartbeatMs = opts.heartbeatMs ?? TIMEOUTS.heartbeat;
  let active: Running | undefined;

  const elapsed = (task: Running) => Date.now() - task.startedAt;

  function finish(task: Running, msg: ExtensionMessage) {
    if (task.done) return;
    task.done = true;
    clearTimeout(task.budgetTimer);
    clearInterval(task.heartbeat);
    task.pending = undefined;
    task.controller.abort(new TaskError('CANCELLED', 'Stopped.'));
    task.emit(msg);
    log(msg.type === 'task.error' ? 'warn' : 'info', msg.type, {
      taskId: task.taskId,
      stage: task.stage,
      ms: elapsed(task),
      ...(msg.type === 'task.error' && { code: msg.payload.code, reason: msg.payload.reason }),
    });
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

  function resumeBudget(task: Running) {
    task.budgetFrom = Date.now();
    task.budgetTimer = setTimeout(
      () => fail(task, 'TIMEOUT', 'That took too long, so I stopped. Want me to try again?', true),
      task.budgetMs,
    );
  }

  function pauseBudget(task: Running) {
    clearTimeout(task.budgetTimer);
    task.budgetMs -= Date.now() - task.budgetFrom;
  }

  function contextFor(task: Running, ownerTabId?: number): TaskContext {
    const { taskId, emit } = task;
    const progress: TaskContext['progress'] = (stage, message, pct) => {
      if (task.done) return;
      task.stage = stage;
      task.lastProgressAt = Date.now();
      emit(extensionMessage('task.progress', { stage, message, ...(pct !== undefined && { pct }) }, taskId));
      log('info', message, { taskId, stage, ms: elapsed(task) });
    };

    function askUser(q: Question, withdraw?: AbortSignal): Promise<Answer> {
      if (task.done) return Promise.reject(task.controller.signal.reason);
      if (task.pending) return Promise.reject(new Error('askUser: a question is already pending'));
      const requestId = crypto.randomUUID();
      const resumeStage = task.stage;
      task.stage = 'awaiting_user';
      pauseBudget(task);
      emit(extensionMessage('task.needs_user', { requestId, ...q }, taskId));
      log('info', `needs_user ${q.kind}`, { taskId, stage: 'awaiting_user', ms: elapsed(task) });

      return new Promise<Answer>((resolve, reject) => {
        // A timed-out question keeps stage 'awaiting_user', so the error says where it gave up.
        const settle = (then: () => void, keepStage = false) => {
          clearTimeout(timer);
          task.controller.signal.removeEventListener('abort', onCancel);
          withdraw?.removeEventListener('abort', onWithdraw);
          if (task.pending?.requestId === requestId) task.pending = undefined;
          if (!task.done) {
            if (!keepStage) task.stage = resumeStage;
            task.lastProgressAt = Date.now();
            resumeBudget(task);
          }
          then();
        };
        const timer = setTimeout(
          () =>
            settle(
              () => reject(new TaskError('USER_TIMEOUT', "I didn't hear an answer, so I stopped.")),
              true,
            ),
          q.timeoutMs,
        );
        const onCancel = () => settle(() => reject(task.controller.signal.reason));
        const onWithdraw = () => settle(() => reject(withdraw!.reason));
        task.controller.signal.addEventListener('abort', onCancel, { once: true });
        withdraw?.addEventListener('abort', onWithdraw, { once: true });
        task.pending = { requestId, answer: (a) => settle(() => resolve(a)) };
      });
    }

    return {
      taskId,
      signal: task.controller.signal,
      ...(ownerTabId !== undefined && { ownerTabId }),
      progress,
      askUser,
    };
  }

  return {
    get activeTaskId(): string | undefined {
      return active?.taskId;
    },

    /** What the popup shows: which task is running and where it is. */
    get activeTask(): { taskId: string; intent: IntentName; stage?: Stage; startedAt: number } | undefined {
      return (
        active && {
          taskId: active.taskId,
          intent: active.intent,
          stage: active.stage,
          startedAt: active.startedAt,
        }
      );
    },

    async start(taskId: string, intent: Intent, emit: Emit, ownerTabId?: number): Promise<void> {
      if (active) fail(active, 'CANCELLED', 'superseded');
      const now = Date.now();
      const task: Running = {
        taskId,
        intent: intent.name,
        controller: new AbortController(),
        emit,
        startedAt: now,
        done: false,
        lastProgressAt: now,
        budgetMs: limits[intent.name],
        budgetFrom: now,
      };
      active = task;
      onChange();
      emit(extensionMessage('task.ack', { intent }, taskId));
      log('info', `task.start ${intent.name}`, { taskId, ms: 0 });

      const handler = handlers[intent.name] as IntentHandler | undefined;
      if (!handler) return fail(task, 'UNSUPPORTED_INTENT', `I can't do ${intent.name} yet.`);

      const ctx = contextFor(task, ownerTabId);
      resumeBudget(task);
      // Keep the user out of silence: repeat the stage every heartbeatMs while nothing else is said.
      task.heartbeat = setInterval(() => {
        const quiet = Date.now() - task.lastProgressAt >= heartbeatMs;
        if (quiet && task.stage && task.stage !== 'awaiting_user') ctx.progress(task.stage, STILL_WORKING);
      }, heartbeatMs / 4);

      try {
        finish(task, extensionMessage('task.result', await handler(intent, ctx), taskId));
      } catch (e) {
        if (task.done) return; // cancelled/superseded/timed out: the terminal error was already sent
        if (e instanceof TaskError) return fail(task, e.code, e.message, e.retryable);
        log('error', 'intent handler crashed', { taskId, error: String(e) });
        fail(task, 'INTERNAL', 'Something went wrong inside Saarathi.', true);
      }
    },

    /** Cancel the active task (only if it matches `taskId`, when given). */
    cancel(taskId?: string): void {
      if (active && (taskId === undefined || active.taskId === taskId)) fail(active, 'CANCELLED', 'Stopped.');
    },

    /** Deliver a task.user_response. Ignored unless it answers the active task's pending question. */
    respond(taskId: string, { requestId, ...answer }: Answer & { requestId: string }): boolean {
      const pending = active?.taskId === taskId ? active.pending : undefined;
      if (pending?.requestId !== requestId) {
        log('info', 'ignored user_response with no matching question', { taskId, requestId });
        return false;
      }
      pending.answer(answer);
      return true;
    },
  };
}

export type TaskRunner = ReturnType<typeof createTaskRunner>;
