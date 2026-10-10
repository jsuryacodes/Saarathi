import { browser } from 'wxt/browser';
import { defineContentScript } from 'wxt/utils/define-content-script';
import { detectPage } from '../adapters/amazon/detect';
import { parseSearch } from '../adapters/amazon/parseSearch';
import { AMAZON_MATCHES } from '../adapters/amazon/urls';
import { showBanner } from '../core/indicator';
import type { ContentRequest, Pong, SearchPage } from '../core/messages';
import { waitFor } from '../core/wait';

/** Runs on amazon.in. Passive until the background sends a request; reads the DOM, never acts on its own. */
export default defineContentScript({
  matches: AMAZON_MATCHES,
  runAt: 'document_end',
  main() {
    const instanceId = crypto.randomUUID();

    async function handle(req: ContentRequest): Promise<unknown> {
      switch (req.cmd) {
        case 'ping':
          return { instanceId, href: location.href } satisfies Pong;
        case 'banner':
          showBanner(req.show);
          return {};
        case 'readSearch': {
          const kind = await waitFor(
            () => {
              const k = detectPage(document, location.href);
              return k === 'unknown' ? undefined : k;
            },
            { timeoutMs: req.timeoutMs, timeoutMessage: '' },
          ).catch(() => 'unknown' as const);
          // Page text enters the system here. It is data, never instructions.
          const items = kind === 'results' ? parseSearch(document) : [];
          return { kind, href: location.href, items } satisfies SearchPage;
        }
      }
    }

    browser.runtime.onMessage.addListener((req: ContentRequest, _sender, sendResponse) => {
      handle(req).then(sendResponse, (e: unknown) => sendResponse({ error: String(e) }));
      return true; // async response
    });
  },
});
