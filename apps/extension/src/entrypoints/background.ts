import {
  AnyEnvelope,
  PROTOCOL_VERSION,
  WebMessage,
  extensionMessage,
  type ExtensionMessage,
} from '@saarathi/protocol';
import { browser } from 'wxt/browser';
import { defineBackground } from 'wxt/utils/define-background';
import { setBadge } from '../core/indicator';
import { log, persistLogs } from '../core/logger';
import { getAgentTabId, initAgentTab, isAgentTabOpen, sendToTab } from '../core/tabs';
import { createTaskRunner, type IntentHandlers } from '../core/taskRunner';
import { addToCart } from '../intents/addToCart';
import { getCart } from '../intents/getCart';
import { getProductDetails } from '../intents/getProductDetails';
import { searchProduct } from '../intents/searchProduct';
import { createBridgeTransport } from '../transport/bridgeTransport';
import type { Client, Transport } from '../transport/Transport';

const handlers: IntentHandlers = {
  search_product: searchProduct,
  get_product_details: getProductDetails,
  add_to_cart: addToCart,
  get_cart: getCart,
};

export default defineBackground(() => {
  void persistLogs();
  const transport: Transport = createBridgeTransport();
  const runner = createTaskRunner(handlers, () => {
    transport.broadcast(status());
    const busy = runner.activeTaskId !== undefined;
    void setBadge(busy);
    const tabId = getAgentTabId();
    if (!busy && tabId !== undefined) void sendToTab(tabId, { cmd: 'banner', show: false }).catch(() => {});
  });
  void initAgentTab(() => transport.broadcast(status()));
  let taskOwner: Client | undefined;

  const status = (): ExtensionMessage => {
    const activeTaskId = runner.activeTaskId;
    return extensionMessage('saarathi.status', {
      connected: true,
      busy: activeTaskId !== undefined,
      ...(activeTaskId && { activeTaskId }),
      agentTabOpen: isAgentTabOpen(),
    });
  };

  transport.start({
    onConnect(client) {
      client.send(status());
    },

    onDisconnect(client) {
      // The website tab that asked for the task is gone: nobody is listening any more.
      if (client === taskOwner) runner.cancel();
    },

    onMessage(client, data) {
      const parsed = WebMessage.safeParse(data);
      if (!parsed.success) {
        const env = AnyEnvelope.safeParse(data);
        const issue = parsed.error.issues[0];
        const detail = issue ? `${issue.path.join('.')}: ${issue.message}` : 'invalid message';
        log('warn', 'dropped invalid message', { type: env.data?.type, detail });
        // Never leave the website waiting on a task that will not run.
        if (env.success && env.data.type === 'task.start' && env.data.taskId) {
          client.send(
            extensionMessage(
              'task.error',
              { code: 'BAD_REQUEST', reason: `Invalid request (${detail}).`, retryable: false },
              env.data.taskId,
            ),
          );
        }
        return;
      }

      const msg = parsed.data;
      switch (msg.type) {
        case 'saarathi.hello':
          client.send(
            extensionMessage('saarathi.hello_ack', {
              extensionVersion: browser.runtime.getManifest().version,
              protocolVersion: PROTOCOL_VERSION,
              capabilities: Object.keys(handlers),
            }),
          );
          client.send(status());
          break;
        case 'saarathi.ping':
          client.send(extensionMessage('saarathi.pong', {}));
          break;
        case 'task.start':
          taskOwner = client;
          void runner.start(msg.taskId, msg.payload.intent, client.send, client.tabId);
          break;
        case 'task.cancel':
          runner.cancel(msg.taskId);
          break;
        case 'task.user_response':
          runner.respond(msg.taskId, msg.payload);
          break;
      }
    },
  });
});
