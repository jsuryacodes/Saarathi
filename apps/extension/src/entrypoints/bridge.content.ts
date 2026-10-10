import { AnyEnvelope, WEB_SOURCE, extensionMessage } from '@saarathi/protocol';
import { browser, type Browser } from 'wxt/browser';
import { defineContentScript } from 'wxt/utils/define-content-script';
import { BRIDGE_PORT_NAME, KEEPALIVE, KEEPALIVE_MS, WEB_APP_MATCHES, isAllowedWebOrigin } from '../config';
import { log } from '../core/logger';

/**
 * Runs on the Saarathi website. Relays window.postMessage (page) <-> runtime Port (background).
 * Only shape-checks messages; the background does the full zod validation.
 */
export default defineContentScript({
  matches: WEB_APP_MATCHES,
  runAt: 'document_start',
  main() {
    // Lets the website detect the extension synchronously.
    document.documentElement.dataset.saarathiExtension = browser.runtime.getManifest().version;

    let port: Browser.runtime.Port | undefined;
    let reconnects = 0;
    const toPage = (msg: unknown) => window.postMessage(msg, location.origin);

    function connect() {
      try {
        port = browser.runtime.connect({ name: BRIDGE_PORT_NAME });
      } catch {
        return shutdown(); // "Extension context invalidated": the extension was reloaded or removed.
      }
      port.onMessage.addListener((msg: unknown) => {
        reconnects = 0;
        toPage(msg);
      });
      port.onDisconnect.addListener(() => {
        port = undefined;
        // The service worker may have restarted: reconnect, unless the extension itself is gone.
        if (browser.runtime?.id && ++reconnects <= 3) connect();
        else shutdown();
      });
    }

    function shutdown() {
      port = undefined;
      clearInterval(keepalive);
      window.removeEventListener('message', onWindowMessage);
      delete document.documentElement.dataset.saarathiExtension;
      toPage(extensionMessage('saarathi.status', { connected: false, busy: false, agentTabOpen: false }));
    }

    function onWindowMessage(event: MessageEvent) {
      if (event.source !== window || event.data?.source !== WEB_SOURCE) return; // also skips our own echoes
      if (!isAllowedWebOrigin(event.origin)) return log('warn', 'dropped message from disallowed origin');
      const env = AnyEnvelope.safeParse(event.data);
      if (!env.success) return log('warn', 'dropped malformed message', { type: event.data?.type });
      send(env.data);
    }

    function send(data: unknown) {
      if (!port) connect();
      try {
        port?.postMessage(data);
      } catch {
        port = undefined; // disconnected mid-flight; the next message reconnects
      }
    }

    window.addEventListener('message', onWindowMessage);
    const keepalive = setInterval(() => send(KEEPALIVE), KEEPALIVE_MS);
    connect();
  },
});
