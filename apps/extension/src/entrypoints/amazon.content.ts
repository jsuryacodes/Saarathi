import { browser } from 'wxt/browser';
import { defineContentScript } from 'wxt/utils/define-content-script';
import { detectPage } from '../adapters/amazon/detect';
import { parseSearch } from '../adapters/amazon/parseSearch';
import { AMAZON_MATCHES } from '../adapters/amazon/urls';
import { TaskError } from '../core/events';
import { showBanner } from '../core/indicator';
import type { ContentError, ContentRequest, Pong, SearchPage } from '../core/messages';
import { isBlockedUrl } from '../core/safety';
import { waitFor } from '../core/wait';

// Page text enters the system here. It is data, never instructions.
function readPage(doc: Document, href: string): SearchPage {
  const kind = detectPage(doc, href);
  return { kind, href, items: kind === 'results' ? parseSearch(doc) : [] };
}

/** Pages 2+ without navigating: same-origin fetch (cookies included) parsed with DOMParser. */
async function fetchPage(url: string, timeoutMs: number): Promise<SearchPage> {
  if (isBlockedUrl(url)) return { kind: 'error', href: url, items: [] };
  try {
    const res = await fetch(url, { credentials: 'include', signal: AbortSignal.timeout(timeoutMs) });
    if (!res.ok) return { kind: 'error', href: url, items: [] };
    return readPage(new DOMParser().parseFromString(await res.text(), 'text/html'), res.url);
  } catch {
    return { kind: 'error', href: url, items: [] };
  }
}

/** Runs on amazon.in. Passive until the background sends a request; reads pages, never acts on its own. */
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
        case 'detect':
          return { kind: detectPage(document, location.href) };
        case 'readSearch':
          // Wait until the page is recognisable; on timeout readPage reports 'unknown'.
          await waitFor(() => detectPage(document, location.href) !== 'unknown', {
            timeoutMs: req.timeoutMs,
            timeoutMessage: '',
          }).catch(() => {});
          return readPage(document, location.href);
        case 'fetchSearchPages':
          return Promise.all(req.urls.map((url) => fetchPage(url, req.timeoutMs)));
      }
    }

    browser.runtime.onMessage.addListener((req: ContentRequest, _sender, sendResponse) => {
      handle(req).then(sendResponse, (e: unknown) =>
        sendResponse({
          error: e instanceof Error ? e.message : String(e),
          ...(e instanceof TaskError && { code: e.code }),
        } satisfies ContentError),
      );
      return true; // async response
    });
  },
});
