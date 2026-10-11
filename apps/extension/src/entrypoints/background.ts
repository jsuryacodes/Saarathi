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
import type { PopupRequest, PopupStatus } from '../core/messages';
import { getAgentTabId, initAgentTab, isAgentTabOpen, sendToTab } from '../core/tabs';
import { createTaskRunner, type IntentHandlers } from '../core/taskRunner';
import { addToCart } from '../intents/addToCart';
import { getCart } from '../intents/getCart';
import { getProductDetails } from '../intents/getProductDetails';
import { getReviews } from '../intents/getReviews';
import { getSimilar } from '../intents/getSimilar';
import { removeFromCart } from '../intents/removeFromCart';
import { searchProduct } from '../intents/searchProduct';
import { createBridgeTransport } from '../transport/bridgeTransport';
import type { Client, Transport } from '../transport/Transport';

const handlers: IntentHandlers = {
  search_product: searchProduct,
  get_product_details: getProductDetails,
  add_to_cart: addToCart,
  get_cart: getCart,
  get_reviews: getReviews,
  get_similar: getSimilar,
  remove_from_cart: removeFromCart,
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
  const websites = new Set<Client>();
  let lastError: PopupStatus['lastError'];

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
      websites.add(client);
      client.send(status());
    },

    onDisconnect(client) {
      websites.delete(client);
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
          void runner.start(
            msg.taskId,
            msg.payload.intent,
            (event) => {
              if (event.type === 'task.error' && event.payload.reason !== 'superseded')
                lastError = { code: event.payload.code, reason: event.payload.reason, at: Date.now() };
              client.send(event);
            },
            client.tabId,
          );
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

  // Popup: status, and the "Stop Saarathi" kill switch. Only our own extension pages may ask
  // (content scripts send from the web page's URL, so they can't).
  browser.runtime.onMessage.addListener((req: PopupRequest, sender, sendResponse) => {
    if (sender.id !== browser.runtime.id || !sender.url?.startsWith(browser.runtime.getURL('/'))) return;
    if (req.popup === 'stop') {
      runner.cancel();
      void setBadge(false);
      const tabId = getAgentTabId();
      if (tabId !== undefined) void sendToTab(tabId, { cmd: 'banner', show: false }).catch(() => {});
      log('info', 'stopped from the popup');
    }
    const task = runner.activeTask;
    sendResponse({
      version: browser.runtime.getManifest().version,
      websites: websites.size,
      agentTabOpen: isAgentTabOpen(),
      ...(task && { task }),
      ...(lastError && { lastError }),
    } satisfies PopupStatus);
  });
});
