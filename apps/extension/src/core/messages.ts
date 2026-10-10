import type { PageKind } from '../adapters/amazon/detect';
import type { RawItem } from '../adapters/amazon/parseSearch';

/** Background → content script requests. Extension-internal, not part of the website protocol. */
export type ContentRequest =
  | { cmd: 'ping' }
  | { cmd: 'banner'; show: boolean }
  | { cmd: 'readSearch'; timeoutMs: number }
  /** Same-origin fetch + DOMParser, in parallel. One SearchPage per url (kind 'error' on failure). */
  | { cmd: 'fetchSearchPages'; urls: string[]; timeoutMs: number };

export interface Pong {
  /** New for every page load, so we can tell the new page from the one being navigated away from. */
  instanceId: string;
  href: string;
}

export interface SearchPage {
  kind: PageKind;
  href: string;
  items: RawItem[];
}
