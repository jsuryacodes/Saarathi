import type {
  CartContents,
  ErrorCode,
  ErrorPayload,
  IntentName,
  ProductDetails,
  ReviewsResult,
  Stage,
} from '@saarathi/protocol';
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
  | { cmd: 'fetchProducts'; asins: string[]; timeoutMs: number }
  /** Read-only: cart badge count and whether an "Added to cart" confirmation is showing. */
  | { cmd: 'cartState' }
  /** The one write action: set quantity and click Add to Cart (via guardClick). */
  | { cmd: 'clickAddToCart'; asin: string; quantity: number }
  /** Remove one product from the cart page showing in the tab (via guardClick), after the user said yes. */
  | { cmd: 'clickRemoveFromCart'; asin: string }
  /** Click "No thanks" on a protection-plan / add-on offer if one is showing. */
  | { cmd: 'dismissAddOns' }
  | { cmd: 'readCart'; timeoutMs: number }
  /** The cart page by same-origin fetch. */
  | { cmd: 'fetchCart'; timeoutMs: number }
  /** Full HTML of the current page, for the popup's "Save page snapshot" (test fixtures). */
  | { cmd: 'snapshot' };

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
  /** What buyers say (product page sections only). Set when kind is 'product'. */
  reviews?: ReviewsResult;
  /** Search words for "the same kind of product", from the breadcrumb trail ("Smartphones"). */
  category?: string;
}

export interface CartState {
  count?: number;
  added: boolean;
  subtotal?: string;
  /** Largest quantity the buy-box dropdown allows; undefined when the offer has no dropdown. */
  maxQuantity?: number;
}

export interface CartPage {
  kind: PageKind;
  href: string;
  /** Set when kind is 'cart'. */
  cart?: CartContents;
}

/** Popup → background (runtime.sendMessage). */
export type PopupRequest = { popup: 'status' } | { popup: 'stop' };

export interface PopupStatus {
  version: string;
  /** Website tabs currently connected through the bridge. */
  websites: number;
  agentTabOpen: boolean;
  task?: { taskId: string; intent: IntentName; stage?: Stage; startedAt: number };
  lastError?: Pick<ErrorPayload, 'code' | 'reason'> & { at: number };
}

export interface Snapshot {
  html: string;
  href: string;
}
