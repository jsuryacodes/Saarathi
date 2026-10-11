import { MatchPattern } from 'wxt/utils/match-patterns';

/**
 * Website origins the bridge is injected on and accepts messages from.
 * Match patterns without a port match every port (localhost:5173, localhost:5174, ...).
 */
export const WEB_APP_MATCHES = [
  'http://localhost/*',
  'http://127.0.0.1/*',
  // TODO: replace with the real production origin of the Saarathi website.
  // `.example` is a reserved TLD, so this placeholder can never match someone else's site.
  'https://saarathi.example/*',
];

const patterns = WEB_APP_MATCHES.map((p) => new MatchPattern(p));

/** Runtime re-check of an origin or URL against WEB_APP_MATCHES. */
export function isAllowedWebOrigin(originOrUrl: string | undefined): boolean {
  if (!originOrUrl) return false;
  try {
    const url = new URL(originOrUrl);
    const root = new URL('/', url).href; // a string: MatchPattern's URL branch needs the DOM `Location` global
    return patterns.some((p) => p.includes(root));
  } catch {
    return false;
  }
}

export const BRIDGE_PORT_NAME = 'saarathi-bridge';
/** Sent bridge → background to keep the MV3 service worker alive while the website is open. */
export const KEEPALIVE = 'saarathi.keepalive';
export const KEEPALIVE_MS = 20_000;

/** Timeouts (ms). On expiry a task ends with TIMEOUT (and its stage), never a hang. */
export const TIMEOUTS = {
  navigation: 15_000,
  waitFor: 8_000,
  pageFetch: 10_000,
  cartVerify: 10_000,
  /** Overall limit per task, excluding time spent waiting for the user. */
  task: {
    search_product: 45_000,
    get_product_details: 30_000,
    add_to_cart: 45_000,
    get_cart: 30_000,
    get_reviews: 30_000,
    get_similar: 45_000,
    remove_from_cart: 45_000,
  },
  /** How long the user gets to sign in / pass a CAPTCHA / enter an OTP in the Amazon tab. */
  handoff: 180_000,
  /** How long a yes/no confirmation waits. */
  confirm: 60_000,
  /** Progress is sent at least this often during long stages. */
  heartbeat: 4_000,
} as const;
