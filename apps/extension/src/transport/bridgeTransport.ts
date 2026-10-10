import { browser } from 'wxt/browser';
import { BRIDGE_PORT_NAME, KEEPALIVE, isAllowedWebOrigin } from '../config';
import { log } from '../core/logger';
import type { Client, Transport } from './Transport';

/** Long-lived runtime Ports opened by bridge.content.ts on the website's tabs. */
export function createBridgeTransport(): Transport {
  const clients = new Set<Client>();
  return {
    start(h) {
      browser.runtime.onConnect.addListener((port) => {
        if (port.name !== BRIDGE_PORT_NAME) return;
        if (!isAllowedWebOrigin(port.sender?.url)) {
          log('warn', 'rejected bridge port from disallowed origin', { url: port.sender?.url });
          return port.disconnect();
        }
        const tabId = port.sender?.tab?.id;
        const client: Client = {
          id: `tab:${tabId}:${crypto.randomUUID().slice(0, 8)}`,
          ...(tabId !== undefined && { tabId }),
          send(msg) {
            try {
              port.postMessage(msg);
            } catch (e) {
              log('warn', 'send to disconnected client', {
                client: client.id,
                type: msg.type,
                error: String(e),
              });
            }
          },
        };
        clients.add(client);
        port.onMessage.addListener((data: unknown) => {
          if (data !== KEEPALIVE) h.onMessage(client, data);
        });
        port.onDisconnect.addListener(() => {
          clients.delete(client);
          h.onDisconnect(client);
        });
        h.onConnect(client);
      });
    },
    broadcast(msg) {
      for (const c of clients) c.send(msg);
    },
  };
}
