import { DEFAULTS, type Item, type SearchResult } from '@saarathi/protocol';
import type { PageKind } from '../adapters/amazon/detect';
import type { RawItem } from '../adapters/amazon/parseSearch';
import { rankItems } from '../adapters/amazon/rank';
import { collapseVariants, dropAccessories, filterItems } from '../adapters/amazon/relevance';
import { describeSearch, searchSummary, spokenTitle } from '../adapters/amazon/summarize';
import { searchUrl } from '../adapters/amazon/urls';
import { TIMEOUTS } from '../config';
import { TaskError } from '../core/events';
import { log } from '../core/logger';
import { handOff, isBlocking } from '../core/handoff';
import type { SearchPage } from '../core/messages';
import { agentTabHandoff, isAgentTabOpen, openInAgentTab, sendToTab } from '../core/tabs';
import type { IntentHandler } from '../core/taskRunner';

function failOn(kind: PageKind, what: string): void {
  switch (kind) {
    case 'login': // only reached when the user didn't get past it after two handoffs
    case 'otp':
      throw new TaskError('LOGIN_REQUIRED', 'Amazon still wants you to sign in.', true);
    case 'captcha':
      throw new TaskError('CAPTCHA', 'Amazon is still showing a security check.', true);
    case 'no_results':
      throw new TaskError('NO_RESULTS', `Amazon found nothing for ${what}.`);
    case 'error':
      throw new TaskError('NAVIGATION_FAILED', 'Amazon showed an error page.', true);
    case 'unknown':
      throw new TaskError('PARSE_FAILED', "I opened Amazon but couldn't read the results.", true);
  }
}

export const searchProduct: IntentHandler<'search_product'> = async (intent, ctx) => {
  const what = describeSearch(intent);
  const limit = intent.limit ?? DEFAULTS.limit;
  const maxPages = intent.maxPages ?? DEFAULTS.maxPages;
  const filters: SearchResult['filters'] = {
    minPrice: intent.minPrice,
    maxPrice: intent.maxPrice,
    minRating: intent.minRating,
    brand: intent.brand,
    sort: intent.sort,
    includeSponsored: intent.includeSponsored ?? DEFAULTS.includeSponsored,
  };
  const select = (raw: RawItem[], f = filters) =>
    collapseVariants(dropAccessories(filterItems(raw, f), intent.query));

  const loadFirstPage = async () => {
    const tabId = await openInAgentTab(searchUrl(intent), ctx.signal);
    const page = await sendToTab<SearchPage>(tabId, { cmd: 'readSearch', timeoutMs: TIMEOUTS.waitFor });
    ctx.signal.throwIfAborted();
    return { tabId, first: page };
  };

  if (!isAgentTabOpen()) ctx.progress('opening_site', 'Opening Amazon.');
  ctx.progress('searching', `Searching Amazon for ${what}.`);
  let { tabId, first } = await loadFirstPage();
  // Sign-in / OTP / CAPTCHA: the user gets past it in the Amazon tab, then we search again.
  for (let handoffs = 0; isBlocking(first.kind) && handoffs < 2; handoffs++) {
    await handOff(ctx, first.kind, agentTabHandoff(tabId, ctx.ownerTabId));
    ctx.progress('searching', `Thanks. Searching Amazon for ${what} again.`);
    ({ tabId, first } = await loadFirstPage());
  }
  failOn(first.kind, what);

  ctx.progress('reading_results', `Reading ${first.items.length} results.`);
  const raw = [...first.items];
  let pagesRead = 1;
  let degraded = false;

  // Pages 2..maxPages, in parallel, only when page 1 left too few candidates.
  if (select(raw).length < limit * 2 && maxPages > 1) {
    ctx.progress('reading_more_pages', 'Reading more results.');
    const urls = Array.from({ length: maxPages - 1 }, (_, i) => searchUrl(intent, i + 2));
    const more = await sendToTab<SearchPage[]>(tabId, {
      cmd: 'fetchSearchPages',
      urls,
      timeoutMs: TIMEOUTS.pageFetch,
    });
    ctx.signal.throwIfAborted();
    for (const page of more) {
      if (page.kind === 'results') {
        raw.push(...page.items);
        pagesRead++;
      } else if (page.kind !== 'no_results') {
        degraded = true;
        log('warn', 'extra search page failed', { taskId: ctx.taskId, url: page.href, kind: page.kind });
      }
    }
  }

  ctx.progress('ranking', 'Picking the best options.');
  const kept = select(raw);
  const items: Item[] = rankItems(kept, intent.maxPrice)
    .slice(0, limit)
    .map(({ item, score, reasons }, i) => ({
      ...item,
      rank: i + 1,
      spokenTitle: spokenTitle(item.title),
      score,
      reasons,
    }));

  // For "Nothing under ₹5,000 matched. The cheapest was ₹6,499.": Amazon's URL filter hid everything
  // over budget, so look at one unfiltered page sorted by price.
  let cheapestOverBudget: number | undefined;
  if (!items.length && intent.maxPrice !== undefined) {
    const url = searchUrl({ ...intent, maxPrice: undefined, sort: 'price_low_high' });
    const [page] = await sendToTab<SearchPage[]>(tabId, {
      cmd: 'fetchSearchPages',
      urls: [url],
      timeoutMs: TIMEOUTS.pageFetch,
    });
    ctx.signal.throwIfAborted();
    const maxPrice = intent.maxPrice;
    const prices = select([...raw, ...(page?.items ?? [])], { ...filters, maxPrice: undefined })
      .map((i) => i.price!.amount)
      .filter((p) => p > maxPrice);
    if (prices.length) cheapestOverBudget = Math.min(...prices);
  }

  return {
    status: !items.length ? 'empty' : degraded ? 'partial' : 'ok',
    intent: 'search_product',
    data: {
      query: intent.query,
      filters,
      totalSeen: new Set(raw.map((i) => i.asin)).size,
      totalAfterFilter: kept.length,
      pagesRead,
      items,
    },
    summary: searchSummary({
      what,
      items,
      total: kept.length,
      maxPrice: intent.maxPrice,
      cheapestOverBudget,
    }),
  };
};
