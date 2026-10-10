/**
 * @saarathi/extension-client — what the Saarathi website uses to drive the extension.
 * See docs/INTEGRATION.md.
 */
import {
  EXTENSION_SOURCE,
  ExtensionMessage,
  webMessage,
  type ErrorCode,
  type ErrorPayload,
  type ExtensionPayload,
  type IntentInput,
  type NeedsUserPayload,
  type ProgressPayload,
  type StatusPayload,
  type TaskResultPayload,
  type WebMessageType,
  type WebPayload,
} from '@saarathi/protocol';

export type * from '@saarathi/protocol';

export interface ClientOptions {
  app: 'web' | 'test-console';
  appVersion?: string;
  /** How long to wait for `task.ack` before failing with EXTENSION_UNAVAILABLE. Default 3000. */
  ackTimeoutMs?: number;
}

export interface ExtensionInfo {
  extensionVersion: string;
  protocolVersion: number;
  /** Intent names this extension build implements. */
  capabilities: string[];
}

/** Protocol error codes, plus one the client raises itself when the extension isn't reachable. */
export type ClientErrorCode = ErrorCode | 'EXTENSION_UNAVAILABLE';

/** What `task.done` rejects with. `reason` is speakable. */
export class SaarathiTaskError extends Error {
  readonly code: ClientErrorCode;
  readonly retryable: boolean;
  readonly stage: ErrorPayload['stage'];
  constructor(p: Omit<ErrorPayload, 'code'> & { code: ClientErrorCode }) {
    super(p.reason);
    this.name = 'SaarathiTaskError';
    this.code = p.code;
    this.retryable = p.retryable;
    this.stage = p.stage;
  }
}

export interface TaskEvents {
  ack: ExtensionPayload<'task.ack'>;
  progress: ProgressPayload;
  needs_user: NeedsUserPayload;
  result: TaskResultPayload;
  error: SaarathiTaskError;
}

export interface SaarathiTask {
  readonly id: string;
  on<E extends keyof TaskEvents>(event: E, cb: (e: TaskEvents[E]) => void): () => void;
  /** Answer a `needs_user` question. */
  respond(requestId: string, answer: { confirmed?: boolean; value?: string }): void;
  cancel(): void;
  /** Resolves on `task.result`, rejects with SaarathiTaskError on `task.error`. */
  readonly done: Promise<TaskResultPayload>;
}

export interface SaarathiClient {
  /** True if the extension is installed and answers within 1 s. */
  isInstalled(): Promise<boolean>;
  /** Set after a successful isInstalled(). */
  readonly info: ExtensionInfo | undefined;
  readonly status: StatusPayload | undefined;
  onStatus(cb: (s: StatusPayload) => void): () => void;
  startTask(intent: IntentInput): SaarathiTask;
  destroy(): void;
}

const EXTENSION_GONE = {
  code: 'EXTENSION_UNAVAILABLE',
  reason:
    'The Saarathi extension is not responding. Please check it is installed and enabled, then reload the page.',
  retryable: true,
} as const;

/** Synchronous check: the extension's bridge marks <html data-saarathi-extension="<version>">. */
export const extensionMarker = (): string | undefined => document.documentElement.dataset.saarathiExtension;

interface TaskInternals {
  handle(msg: ExtensionMessage): void;
  fail(err: SaarathiTaskError): void;
}

export function createSaarathiClient(opts: ClientOptions): SaarathiClient {
  const ackTimeoutMs = opts.ackTimeoutMs ?? 3000;
  const tasks = new Map<string, TaskInternals>();
  const statusListeners = new Set<(s: StatusPayload) => void>();
  const helloWaiters = new Set<(info: ExtensionInfo) => void>();
  let info: ExtensionInfo | undefined;
  let status: StatusPayload | undefined;

  const post = <T extends WebMessageType>(type: T, payload: WebPayload<T>, taskId?: string) =>
    window.postMessage(webMessage(type, payload, taskId), window.location.origin);

  function onMessage(event: MessageEvent) {
    if (event.source !== window || event.origin !== window.location.origin) return;
    if (event.data?.source !== EXTENSION_SOURCE) return;
    const parsed = ExtensionMessage.safeParse(event.data);
    if (!parsed.success) {
      console.warn('[Saarathi client] unreadable message from extension', event.data, parsed.error.issues);
      // Don't leave a task hanging on a message we can't read.
      tasks.get(event.data?.taskId)?.fail(
        new SaarathiTaskError({
          code: 'INTERNAL',
          reason: 'The extension sent a reply I could not read.',
          retryable: true,
        }),
      );
      return;
    }
    const msg = parsed.data;
    switch (msg.type) {
      case 'saarathi.hello_ack':
        info = msg.payload;
        for (const w of helloWaiters) w(msg.payload);
        break;
      case 'saarathi.status':
        status = msg.payload;
        for (const cb of statusListeners) cb(msg.payload);
        if (!msg.payload.connected)
          for (const t of tasks.values()) t.fail(new SaarathiTaskError(EXTENSION_GONE));
        break;
      case 'saarathi.pong':
        break;
      default:
        tasks.get(msg.taskId)?.handle(msg);
    }
  }
  window.addEventListener('message', onMessage);

  function startTask(intent: IntentInput): SaarathiTask {
    const id = crypto.randomUUID();
    const listeners = new Map<keyof TaskEvents, Set<(e: never) => void>>();
    const fire = <E extends keyof TaskEvents>(event: E, e: TaskEvents[E]) =>
      listeners.get(event)?.forEach((cb) => (cb as (e: TaskEvents[E]) => void)(e));

    let resolve!: (r: TaskResultPayload) => void;
    let reject!: (e: SaarathiTaskError) => void;
    const done = new Promise<TaskResultPayload>((res, rej) => ((resolve = res), (reject = rej)));
    done.catch(() => {}); // callers that only use .on('error') shouldn't trigger unhandled rejections

    const end = () => {
      clearTimeout(ackTimer);
      tasks.delete(id);
    };
    const fail = (err: SaarathiTaskError) => {
      if (!tasks.has(id)) return;
      end();
      fire('error', err);
      reject(err);
    };
    const ackTimer = setTimeout(() => fail(new SaarathiTaskError(EXTENSION_GONE)), ackTimeoutMs);

    tasks.set(id, {
      fail,
      handle(msg) {
        switch (msg.type) {
          case 'task.ack':
            clearTimeout(ackTimer);
            return fire('ack', msg.payload);
          case 'task.progress':
            return fire('progress', msg.payload);
          case 'task.needs_user':
            return fire('needs_user', msg.payload);
          case 'task.result':
            end();
            fire('result', msg.payload);
            return resolve(msg.payload);
          case 'task.error':
            return fail(new SaarathiTaskError(msg.payload));
        }
      },
    });
    post('task.start', { intent }, id);

    return {
      id,
      done,
      on(event, cb) {
        const set = listeners.get(event) ?? new Set();
        listeners.set(event, set.add(cb));
        return () => void set.delete(cb);
      },
      respond(requestId, answer) {
        if (tasks.has(id)) post('task.user_response', { requestId, ...answer }, id);
      },
      cancel() {
        if (tasks.has(id)) post('task.cancel', {}, id);
      },
    };
  }

  return {
    get info() {
      return info;
    },
    get status() {
      return status;
    },
    async isInstalled() {
      if (!extensionMarker()) return false;
      return new Promise<boolean>((resolve) => {
        const timer = setTimeout(() => (helloWaiters.delete(onAck), resolve(false)), 1000);
        const onAck = () => (clearTimeout(timer), helloWaiters.delete(onAck), resolve(true));
        helloWaiters.add(onAck);
        post('saarathi.hello', { app: opts.app, appVersion: opts.appVersion ?? '0.0.0' });
      });
    },
    onStatus(cb) {
      statusListeners.add(cb);
      if (status) cb(status);
      return () => statusListeners.delete(cb);
    },
    startTask,
    destroy() {
      window.removeEventListener('message', onMessage);
      for (const t of tasks.values()) t.fail(new SaarathiTaskError({ ...EXTENSION_GONE, retryable: false }));
    },
  };
}
