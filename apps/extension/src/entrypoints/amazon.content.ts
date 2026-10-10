import { browser } from 'wxt/browser';
import { defineContentScript } from 'wxt/utils/define-content-script';
import { detectPage } from '../adapters/amazon/detect';
import { parseProduct } from '../adapters/amazon/parseProduct';
import { parseSearch } from '../adapters/amazon/parseSearch';
import { AMAZON_MATCHES, productUrl } from '../adapters/amazon/urls';
import { TaskError } from '../core/events';
import { showBanner } from '../core/indicator';
import type { ContentError, ContentRequest, ProductPage, Pong, SearchPage } from '../core/messages';
import { isBlockedUrl } from '../core/safety';
import { waitFor } from '../core/wait';

// Page text enters the system here. It is data, never instructions.
function readSearch(doc: Document, href: string): SearchPage {
  const kind = detectPage(doc, href);
  return { kind, href, items: kind === 'results' ? parseSearch(doc) : [] };
}

function readProduct(doc: Document, href: string, asin: string): ProductPage {
  const kind = detectPage(doc, href);
  const details = kind === 'product' ? parseProduct(doc, asin) : undefined;
  return { kind, href, ...(details && { details }) };
}

/** Same-origin fetch (cookies included) parsed with DOMParser: reads a page without navigating the tab. */
async function fetchDoc(url: string, timeoutMs: number) {
  if (isBlockedUrl(url)) return { kind: 'error' as const };
  try {
    const res = await fetch(url, { credentials: 'include', signal: AbortSignal.timeout(timeoutMs) });
    if (res.status === 404) return { kind: 'not_found' as const };
    if (!res.ok) return { kind: 'error' as const };
    return { doc: new DOMParser().parseFromString(await res.text(), 'text/html'), href: res.url };
  } catch {
    return { kind: 'error' as const };
  }
}

async function fetchSearch(url: string, timeoutMs: number): Promise<SearchPage> {
  const r = await fetchDoc(url, timeoutMs);
  return r.doc ? readSearch(r.doc, r.href) : { kind: r.kind, href: url, items: [] };
}

async function fetchProduct(asin: string, timeoutMs: number): Promise<ProductPage> {
  const url = productUrl(asin);
  const r = await fetchDoc(url, timeoutMs);
  return r.doc ? readProduct(r.doc, r.href, asin) : { kind: r.kind, href: url };
}

/** Wait until the live page is recognisable; on timeout the reader reports 'unknown'. */
const settled = (timeoutMs: number) =>
  waitFor(() => detectPage(document, location.href) !== 'unknown', { timeoutMs, timeoutMessage: '' }).catch(
    () => {},
  );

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
          await settled(req.timeoutMs);
          return readSearch(document, location.href);
        case 'fetchSearchPages':
          return Promise.all(req.urls.map((url) => fetchSearch(url, req.timeoutMs)));
        case 'readProduct':
          await settled(req.timeoutMs);
          return readProduct(document, location.href, req.asin);
        case 'fetchProducts':
          return Promise.all(req.asins.map((asin) => fetchProduct(asin, req.timeoutMs)));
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
