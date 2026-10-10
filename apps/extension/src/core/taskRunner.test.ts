import type { ExtensionMessage as Msg, TaskResultPayload } from '@saarathi/protocol';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TaskError } from './events';
import {
  STILL_WORKING,
  createTaskRunner,
  type Answer,
  type IntentHandlers,
  type RunnerOptions,
} from './taskRunner';

const result: TaskResultPayload = {
  status: 'ok',
  intent: 'get_cart',
  data: { items: [] },
  summary: 'Empty.',
};

function setup(handlers: IntentHandlers, opts?: RunnerOptions) {
  const sent: Msg[] = [];
  const runner = createTaskRunner(handlers, () => {}, opts);
  const emit = (m: Msg) => sent.push(m);
  const of = (taskId: string) => sent.filter((m) => 'taskId' in m && m.taskId === taskId).map((m) => m.type);
  return { runner, emit, sent, of };
}

/** A handler that waits until the test releases it, ignoring aborts (worst case). */
function gate() {
  let release!: () => void;
  const p = new Promise<void>((r) => (release = r));
  return { p, release };
}

describe('taskRunner', () => {
  it('acks, then sends exactly one result', async () => {
    const { runner, emit, of } = setup({ get_cart: async () => result });
    await runner.start('t1', { name: 'get_cart' }, emit);
    expect(of('t1')).toEqual(['task.ack', 'task.result']);
    expect(runner.activeTaskId).toBeUndefined();
  });

  it('supersedes a running task with CANCELLED "superseded"', async () => {
    const g = gate();
    const { runner, emit, sent, of } = setup({
      get_cart: async (_i, ctx) => {
        ctx.progress('reading_results', 'Reading.');
        await g.p;
        return result;
      },
    });
    const first = runner.start('t1', { name: 'get_cart' }, emit);
    const second = runner.start('t2', { name: 'get_cart' }, emit);
    const cancelled = sent.find((m) => m.type === 'task.error');
    expect(cancelled?.payload).toMatchObject({
      code: 'CANCELLED',
      reason: 'superseded',
      stage: 'reading_results',
    });
    g.release();
    await Promise.all([first, second]);
    expect(of('t1')).toEqual(['task.ack', 'task.progress', 'task.error']);
    expect(of('t2')).toEqual(['task.ack', 'task.progress', 'task.result']);
  });

  it('cancel ends the task immediately and ignores the late result', async () => {
    const g = gate();
    const { runner, emit, of } = setup({ get_cart: () => g.p.then(() => result) });
    const run = runner.start('t1', { name: 'get_cart' }, emit);
    runner.cancel('other-task');
    expect(runner.activeTaskId).toBe('t1');
    runner.cancel('t1');
    expect(of('t1')).toEqual(['task.ack', 'task.error']);
    g.release();
    await run;
    expect(of('t1')).toEqual(['task.ack', 'task.error']);
  });

  it('maps missing handlers, TaskError and crashes to task.error', async () => {
    const { runner, emit, sent } = setup({
      get_product_details: async () => {
        throw new TaskError('PRODUCT_UNAVAILABLE', 'That one is out of stock.');
      },
      add_to_cart: async () => {
        throw new Error('boom');
      },
    });
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await runner.start('t1', { name: 'get_cart' }, emit);
    await runner.start('t2', { name: 'get_product_details', asin: 'B0CHX1W1XY' }, emit);
    await runner.start('t3', { name: 'add_to_cart', asin: 'B0CHX1W1XY' }, emit);
    const codes = sent.flatMap((m) => (m.type === 'task.error' ? [m.payload.code] : []));
    expect(codes).toEqual(['UNSUPPORTED_INTENT', 'PRODUCT_UNAVAILABLE', 'INTERNAL']);
  });
});

describe('needs_user / user_response', () => {
  afterEach(() => void vi.useRealTimers());
  vi.spyOn(console, 'info').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});

  const confirmCart: IntentHandlers = {
    get_cart: async (_i, ctx) => {
      ctx.progress('opening_product', 'Opening the product.');
      const a: Answer = await ctx.askUser({ kind: 'confirm_action', prompt: 'Add it?', timeoutMs: 60_000 });
      if (!a.confirmed) throw new TaskError('USER_DECLINED', "Okay, I won't add it.");
      return result;
    },
  };
  const question = (sent: Msg[]) => {
    const q = sent.find((m) => m.type === 'task.needs_user');
    if (q?.type !== 'task.needs_user') throw new Error('no question');
    return q.payload;
  };

  it('resumes only on the matching requestId, and only once', async () => {
    const { runner, emit, sent, of } = setup(confirmCart);
    const run = runner.start('t1', { name: 'get_cart' }, emit);
    await vi.waitFor(() => question(sent));
    const { requestId, kind, timeoutMs } = question(sent);
    expect({ kind, timeoutMs }).toEqual({ kind: 'confirm_action', timeoutMs: 60_000 });

    expect(runner.respond('t1', { requestId: 'stale', confirmed: true })).toBe(false);
    expect(runner.respond('other-task', { requestId, confirmed: true })).toBe(false);
    expect(runner.respond('t1', { requestId, confirmed: true })).toBe(true);
    expect(runner.respond('t1', { requestId, confirmed: false })).toBe(false); // single-use
    await run;
    expect(of('t1')).toEqual(['task.ack', 'task.progress', 'task.needs_user', 'task.result']);
  });

  it('maps "no" to USER_DECLINED and silence to USER_TIMEOUT', async () => {
    vi.useFakeTimers();
    const { runner, emit, sent } = setup(confirmCart);
    const no = runner.start('t1', { name: 'get_cart' }, emit);
    await vi.waitFor(() => question(sent));
    runner.respond('t1', { requestId: question(sent).requestId, confirmed: false });
    await no;
    const silent = runner.start('t2', { name: 'get_cart' }, emit);
    await vi.advanceTimersByTimeAsync(60_000);
    await silent;
    const errors = sent.flatMap((m) =>
      m.type === 'task.error' ? [[m.taskId, m.payload.code, m.payload.stage]] : [],
    );
    expect(errors).toEqual([
      ['t1', 'USER_DECLINED', 'opening_product'],
      ['t2', 'USER_TIMEOUT', 'awaiting_user'],
    ]);
  });

  it('cancel while waiting ends the task at once', async () => {
    const { runner, emit, sent, of } = setup(confirmCart);
    const run = runner.start('t1', { name: 'get_cart' }, emit);
    await vi.waitFor(() => question(sent));
    runner.cancel('t1');
    await run;
    expect(of('t1')).toEqual(['task.ack', 'task.progress', 'task.needs_user', 'task.error']);
    expect(runner.respond('t1', { requestId: question(sent).requestId, confirmed: true })).toBe(false);
  });
});

describe('time limits and heartbeat', () => {
  afterEach(() => void vi.useRealTimers());

  const slow: IntentHandlers = {
    get_cart: async (_i, ctx) => {
      ctx.progress('reading_results', 'Reading.');
      await new Promise((r) => setTimeout(r, 10_000));
      await ctx.askUser({ kind: 'login_required', prompt: 'Sign in?', timeoutMs: 120_000 });
      await new Promise((r) => setTimeout(r, 10_000));
      return result;
    },
  };

  it('ends with TIMEOUT and the stage when the overall limit runs out', async () => {
    vi.useFakeTimers();
    const { runner, emit, sent } = setup(slow, { limits: { get_cart: 5_000 }, heartbeatMs: 60_000 });
    const run = runner.start('t1', { name: 'get_cart' }, emit);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(sent.at(-1)?.payload).toMatchObject({
      code: 'TIMEOUT',
      stage: 'reading_results',
      retryable: true,
    });
    await vi.runAllTimersAsync();
    await run;
    expect(sent.filter((m) => m.type === 'task.error' || m.type === 'task.result')).toHaveLength(1);
  });

  it('does not count time spent waiting for the user', async () => {
    vi.useFakeTimers();
    const { runner, emit, sent } = setup(slow, { limits: { get_cart: 25_000 }, heartbeatMs: 60_000 });
    const run = runner.start('t1', { name: 'get_cart' }, emit);
    await vi.advanceTimersByTimeAsync(10_000); // 10 s used, now waiting for the user
    await vi.advanceTimersByTimeAsync(100_000); // user takes 100 s to sign in
    const q = sent.find((m) => m.type === 'task.needs_user');
    runner.respond('t1', { requestId: (q?.payload as { requestId: string }).requestId });
    await vi.advanceTimersByTimeAsync(10_000); // 20 s of 25 s used
    await run;
    expect(sent.at(-1)?.type).toBe('task.result');
  });

  it('says "Still working on it." during long silent stages, but not while waiting for the user', async () => {
    vi.useFakeTimers();
    const { runner, emit, sent } = setup(slow, { limits: { get_cart: 60_000 }, heartbeatMs: 4_000 });
    const run = runner.start('t1', { name: 'get_cart' }, emit);
    await vi.advanceTimersByTimeAsync(10_000);
    const beats = () => sent.filter((m) => m.type === 'task.progress' && m.payload.message === STILL_WORKING);
    expect(beats().length).toBe(2);
    expect(beats()[0]?.payload).toMatchObject({ stage: 'reading_results' });
    await vi.advanceTimersByTimeAsync(60_000); // waiting for the user: silence is fine
    expect(beats().length).toBe(2);
    runner.cancel();
    await run;
  });
});
