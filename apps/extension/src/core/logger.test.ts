import { describe, expect, it, vi } from 'vitest';

const store: Record<string, unknown> = { logs: [{ ts: 1, level: 'info', msg: 'from before a restart' }] };
vi.mock('wxt/browser', () => ({
  browser: {
    storage: {
      session: {
        get: async (k: string) => ({ [k]: store[k] }),
        set: async (o: Record<string, unknown>) => Object.assign(store, o),
      },
    },
  },
}));

describe('logger ring buffer', () => {
  it('keeps the newest 500 entries across a worker restart', async () => {
    vi.useFakeTimers();
    vi.spyOn(console, 'info').mockImplementation(() => {});
    const { LOG_LIMIT, log, persistLogs, readLogs } = await import('./logger');
    await persistLogs();
    for (let i = 0; i < LOG_LIMIT + 20; i++)
      log('info', `entry ${i}`, { taskId: 't1', stage: 'searching', ms: i });
    await vi.runAllTimersAsync();
    const logs = await readLogs();
    expect(logs).toHaveLength(LOG_LIMIT);
    expect(logs[0]?.msg).toBe('entry 20');
    expect(logs.at(-1)).toMatchObject({
      level: 'info',
      msg: 'entry 519',
      taskId: 't1',
      stage: 'searching',
      ms: 519,
    });
    vi.useRealTimers();
  });
});
