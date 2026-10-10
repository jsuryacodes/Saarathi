import {
  ExtensionMessage,
  Intent,
  type ExtensionMessage as Msg,
  type TaskResultPayload,
} from '@saarathi/protocol';
import { describe, expect, it, vi } from 'vitest';
import { mockSearch } from '../intents/mockSearch';
import { TaskError } from './events';
import { createTaskRunner, type IntentHandlers } from './taskRunner';

const search = Intent.parse({ name: 'search_product', query: 'phone', maxPrice: 50000 });
const result: TaskResultPayload = {
  status: 'ok',
  intent: 'get_cart',
  data: { items: [] },
  summary: 'Empty.',
};

function setup(handlers: IntentHandlers) {
  const sent: Msg[] = [];
  const runner = createTaskRunner(handlers, () => {});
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

  it('mock search emits schema-valid messages', async () => {
    vi.useFakeTimers();
    const { runner, emit, sent } = setup({ search_product: mockSearch });
    const run = runner.start('t1', search, emit);
    await vi.runAllTimersAsync();
    await run;
    vi.useRealTimers();
    for (const m of sent) expect(ExtensionMessage.safeParse(m).success, m.type).toBe(true);
    expect(sent.at(-1)?.type).toBe('task.result');
  });
});
