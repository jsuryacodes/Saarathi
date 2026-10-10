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

/** Per-stage timeouts (ms). */
export const TIMEOUTS = {
  navigation: 15_000,
  waitFor: 8_000,
  pageFetch: 10_000,
  cartVerify: 10_000,
  search: 45_000,
} as const;
