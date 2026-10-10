import { DEFAULTS, type Item, type SearchResult } from '@saarathi/protocol';
import type { PageKind } from '../adapters/amazon/detect';
import type { RawItem } from '../adapters/amazon/parseSearch';
import { filterItems } from '../adapters/amazon/relevance';
import { describeSearch, spokenTitle } from '../adapters/amazon/summarize';
import { searchUrl } from '../adapters/amazon/urls';
import { TIMEOUTS } from '../config';
import { TaskError } from '../core/events';
import type { SearchPage } from '../core/messages';
import { isAgentTabOpen, openInAgentTab, sendToTab } from '../core/tabs';
import type { IntentHandler } from '../core/taskRunner';

function failOn(kind: PageKind, what: string): void {
  switch (kind) {
    case 'login': // PR #5 turns these two into a needs_user handoff that resumes by itself.
      throw new TaskError('LOGIN_REQUIRED', 'Amazon wants you to sign in first.', true);
    case 'captcha':
      throw new TaskError('CAPTCHA', 'Amazon is showing a security check.', true);
    case 'no_results':
      throw new TaskError('NO_RESULTS', `Amazon found nothing for ${what}.`);
    case 'error':
      throw new TaskError('NAVIGATION_FAILED', 'Amazon showed an error page.', true);
    case 'unknown':
      throw new TaskError('PARSE_FAILED', "I opened Amazon but couldn't read the results.", true);
  }
}

const toItem = (raw: RawItem, rank: number): Item => ({
  ...raw,
  rank,
  spokenTitle: spokenTitle(raw.title),
  score: 0, // ranking arrives in PR #4; for now items keep Amazon's order
  reasons: [],
});

export const searchProduct: IntentHandler<'search_product'> = async (intent, ctx) => {
  const what = describeSearch(intent);
  const filters: SearchResult['filters'] = {
    minPrice: intent.minPrice,
    maxPrice: intent.maxPrice,
    minRating: intent.minRating,
    brand: intent.brand,
    sort: intent.sort,
    includeSponsored: intent.includeSponsored ?? DEFAULTS.includeSponsored,
  };

  if (!isAgentTabOpen()) ctx.progress('opening_site', 'Opening Amazon.');
  ctx.progress('searching', `Searching Amazon for ${what}.`);
  const tabId = await openInAgentTab(searchUrl(intent), ctx.signal);

  const page = await sendToTab<SearchPage>(tabId, { cmd: 'readSearch', timeoutMs: TIMEOUTS.waitFor });
  ctx.signal.throwIfAborted();
  failOn(page.kind, what);

  ctx.progress('reading_results', 'Reading the results.');
  const kept = filterItems(page.items, filters);
  const items = kept.slice(0, intent.limit ?? DEFAULTS.limit).map((r, i) => toItem(r, i + 1));
  const top = items[0];

  return {
    status: items.length ? 'ok' : 'empty',
    intent: 'search_product',
    data: {
      query: intent.query,
      filters,
      totalSeen: page.items.length,
      totalAfterFilter: kept.length,
      pagesRead: 1,
      items,
    },
    summary: top
      ? `I found ${kept.length} results for ${what}. The first is the ${top.spokenTitle} at ${top.price?.display}.`
      : `Amazon showed ${page.items.length} results, but none matched ${what}.`,
  };
};
