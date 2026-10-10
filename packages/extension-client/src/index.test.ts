// @vitest-environment happy-dom
import {
  WEB_SOURCE,
  extensionMessage,
  type ExtensionMessage,
  type TaskResultPayload,
  type WebMessage,
} from '@saarathi/protocol';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SaarathiTaskError, createSaarathiClient } from './index';

/**
 * Stands in for the extension's bridge. Replies are dispatched directly because happy-dom's
 * postMessage doesn't set `event.source === window` the way Chrome does.
 */
function fakeExtension(reply: (m: WebMessage, send: (x: ExtensionMessage) => void) => void) {
  const send = (data: ExtensionMessage) =>
    setTimeout(() =>
      window.dispatchEvent(
        new MessageEvent('message', { data, origin: window.location.origin, source: window }),
      ),
    );
  const onMsg = (e: MessageEvent) => e.data?.source === WEB_SOURCE && reply(e.data, send);
  window.addEventListener('message', onMsg);
  return () => window.removeEventListener('message', onMsg);
}

const okResult: TaskResultPayload = {
  status: 'ok',
  intent: 'get_cart',
  data: { items: [] },
  summary: 'Your cart is empty.',
};
let stop = () => {};

beforeEach(() => {
  document.documentElement.dataset.saarathiExtension = '0.1.0';
});
afterEach(() => {
  stop();
  delete document.documentElement.dataset.saarathiExtension;
});

describe('extension client', () => {
  it('isInstalled is false without the bridge marker', async () => {
    delete document.documentElement.dataset.saarathiExtension;
    expect(await createSaarathiClient({ app: 'test-console' }).isInstalled()).toBe(false);
  });

  it('handshakes, streams progress and resolves the result', async () => {
    stop = fakeExtension((m, send) => {
      if (m.type === 'saarathi.hello') {
        send(
          extensionMessage('saarathi.hello_ack', {
            extensionVersion: '0.1.0',
            protocolVersion: 1,
            capabilities: [],
          }),
        );
        send(extensionMessage('saarathi.status', { connected: true, busy: false, agentTabOpen: false }));
      }
      if (m.type === 'task.start') {
        send(extensionMessage('task.ack', { intent: { name: 'get_cart' } }, m.taskId));
        send(
          extensionMessage('task.progress', { stage: 'opening_site', message: 'Opening Amazon.' }, m.taskId),
        );
        send(extensionMessage('task.result', okResult, m.taskId));
      }
    });
    const client = createSaarathiClient({ app: 'test-console' });
    expect(await client.isInstalled()).toBe(true);
    expect(client.info?.extensionVersion).toBe('0.1.0');
    const status = await new Promise((r) => client.onStatus(r)); // status follows hello_ack
    expect(status).toMatchObject({ connected: true });

    const task = client.startTask({ name: 'get_cart' });
    const progress: string[] = [];
    task.on('progress', (p) => progress.push(p.message));
    expect(await task.done).toEqual(okResult);
    expect(progress).toEqual(['Opening Amazon.']);
    client.destroy();
  });

  it('rejects with the extension error code', async () => {
    stop = fakeExtension((m, send) => {
      if (m.type === 'task.start')
        send(
          extensionMessage(
            'task.error',
            { code: 'CANCELLED', reason: 'Stopped.', retryable: false },
            m.taskId,
          ),
        );
    });
    const client = createSaarathiClient({ app: 'test-console' });
    await expect(client.startTask({ name: 'get_cart' }).done).rejects.toMatchObject({ code: 'CANCELLED' });
    client.destroy();
  });

  it('fails fast when the extension never acks or disconnects', async () => {
    const client = createSaarathiClient({ app: 'test-console', ackTimeoutMs: 20 });
    const err = await client.startTask({ name: 'get_cart' }).done.catch((e: unknown) => e);
    expect(err).toBeInstanceOf(SaarathiTaskError);
    expect((err as SaarathiTaskError).code).toBe('EXTENSION_UNAVAILABLE');

    stop = fakeExtension((m, send) => {
      if (m.type === 'task.start') {
        send(extensionMessage('task.ack', { intent: { name: 'get_cart' } }, m.taskId));
        send(extensionMessage('saarathi.status', { connected: false, busy: false, agentTabOpen: false }));
      }
    });
    await expect(client.startTask({ name: 'get_cart' }).done).rejects.toMatchObject({
      code: 'EXTENSION_UNAVAILABLE',
    });
    client.destroy();
  });
});
