import type { ErrorCode, ProductDetails } from '@saarathi/protocol';
import type { PageKind } from '../adapters/amazon/detect';
import type { RawItem } from '../adapters/amazon/parseSearch';

/** Background → content script requests. Extension-internal, not part of the website protocol. */
export type ContentRequest =
  | { cmd: 'ping' }
  | { cmd: 'banner'; show: boolean }
  /** What kind of page is showing right now (used to watch a sign-in/CAPTCHA handoff). */
  | { cmd: 'detect' }
  | { cmd: 'readSearch'; timeoutMs: number }
  /** Same-origin fetch + DOMParser, in parallel. One SearchPage per url (kind 'error' on failure). */
  | { cmd: 'fetchSearchPages'; urls: string[]; timeoutMs: number }
  | { cmd: 'readProduct'; asin: string; timeoutMs: number }
  /** Product pages by same-origin fetch, in parallel. One ProductPage per ASIN. */
  | { cmd: 'fetchProducts'; asins: string[]; timeoutMs: number };

export interface Pong {
  /** New for every page load, so we can tell the new page from the one being navigated away from. */
  instanceId: string;
  href: string;
}

/** What the content script sends back when a request fails; `code` survives the trip as a TaskError. */
export interface ContentError {
  error: string;
  code?: ErrorCode;
}

export interface SearchPage {
  kind: PageKind;
  href: string;
  items: RawItem[];
}

export interface ProductPage {
  kind: PageKind;
  href: string;
  /** Set when kind is 'product'. */
  details?: ProductDetails;
}
