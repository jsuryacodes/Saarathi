import type { PageKind } from '../adapters/amazon/detect';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ExtensionMessage } from '@saarathi/protocol';
import { TaskError } from './events';
import { handOff, type HandoffTab } from './handoff';
import { createTaskRunner } from './taskRunner';

vi.spyOn(console, 'info').mockImplementation(() => {});
vi.spyOn(console, 'warn').mockImplementation(() => {});
afterEach(() => void vi.useRealTimers());

/** Runs handOff inside a real task and reports how the task ended. */
function scenario(pages: (PageKind | undefined)[], timeoutMs = 180_000) {
  const sent: ExtensionMessage[] = [];
  const calls: string[] = [];
  let i = 0;
  const tab: HandoffTab = {
    focus: async () => void calls.push('focus'),
    check: async () => pages[Math.min(i++, pages.length - 1)],
    restore: async () => void calls.push('restore'),
  };
  const runner = createTaskRunner(
    {
      get_cart: async (_i, ctx) => {
        ctx.progress('searching', 'Searching.');
        await handOff(ctx, 'login', tab, timeoutMs);
        calls.push('resumed');
        return { status: 'ok', intent: 'get_cart', data: { items: [] }, summary: '' };
      },
    },
    () => {},
    { heartbeatMs: 1e9 },
  );
  const done = runner.start('t1', { name: 'get_cart' }, (m) => sent.push(m));
  const question = () =>
    sent.find((m) => m.type === 'task.needs_user')?.payload as { requestId: string; kind: string };
  return { runner, sent, calls, done, question };
}

describe('handOff', () => {
  it('asks, focuses the Amazon tab, and resumes by itself once sign-in is done', async () => {
    const s = scenario(['login', 'login', undefined, 'otp', 'results']);
    await s.done;
    expect(s.question()).toMatchObject({ kind: 'login_required' });
    expect(s.calls).toEqual(['focus', 'restore', 'resumed']);
    expect(s.sent.at(-1)?.type).toBe('task.result');
    // the question was withdrawn: a late answer is ignored
    expect(s.runner.respond('t1', { requestId: s.question().requestId, confirmed: true })).toBe(false);
  });

  it('stops with USER_DECLINED when the user says no', async () => {
    const s = scenario(['login']);
    await vi.waitFor(() => s.question());
    s.runner.respond('t1', { requestId: s.question().requestId, confirmed: false });
    await s.done;
    expect(s.sent.at(-1)?.payload).toMatchObject({ code: 'USER_DECLINED' });
    expect(s.calls).not.toContain('resumed');
  });

  it('keeps waiting for the page when the user says "done" too early', async () => {
    const s = scenario(['login', 'login', 'login', 'login', 'login', 'results']);
    await vi.waitFor(() => s.question());
    s.runner.respond('t1', { requestId: s.question().requestId, confirmed: true });
    await s.done;
    expect(s.calls).toContain('resumed');
  });

  it('gives up with LOGIN_REQUIRED after the timeout', async () => {
    vi.useFakeTimers();
    const s = scenario(['login'], 180_000);
    await vi.advanceTimersByTimeAsync(180_000);
    await s.done;
    expect(s.sent.at(-1)?.payload).toMatchObject({
      code: 'LOGIN_REQUIRED',
      retryable: true,
      stage: 'awaiting_user',
    });
    expect(s.calls).toEqual(['focus']);
  });

  it('a cancel during the wait wins', async () => {
    const s = scenario(['login']);
    await vi.waitFor(() => s.question());
    s.runner.cancel();
    await s.done;
    expect(s.sent.at(-1)?.payload).toMatchObject({ code: 'CANCELLED' });
    expect(TaskError).toBeDefined();
  });
});
