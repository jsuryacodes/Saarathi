import { DEFAULTS, type Item } from '@saarathi/protocol';
import { formatInr } from '../adapters/amazon/price';
import { rankItems } from '../adapters/amazon/rank';
import { selectSimilar, similarSearch } from '../adapters/amazon/similar';
import { similarSummary, spokenTitle } from '../adapters/amazon/summarize';
import { searchUrl } from '../adapters/amazon/urls';
import { TIMEOUTS } from '../config';
import { pageError } from '../core/handoff';
import type { SearchPage } from '../core/messages';
import { openAndRead, sendToTab } from '../core/tabs';
import type { IntentHandler } from '../core/taskRunner';
import { loadProduct } from './loadProduct';

/** The same kind of product at a similar price, ranked like a search. */
export const getSimilar: IntentHandler<'get_similar'> = async ({ asin, limit }, ctx) => {
  const product = await loadProduct(asin, ctx);
  const base = product.details;
  if (!base) throw pageError(product.kind);

  const search = similarSearch(base, product.category);
  const around = base.price ? ` around ${formatInr(base.price.amount)}` : '';
  ctx.progress('searching', `Looking for other ${search.query}${around}.`);
  const { tabId, page: first } = await openAndRead(
    ctx,
    searchUrl(search),
    (id) => sendToTab<SearchPage>(id, { cmd: 'readSearch', timeoutMs: TIMEOUTS.waitFor }),
    () => ctx.progress('searching', `Thanks. Looking for other ${search.query} again.`),
  );
  if (first.kind !== 'results' && first.kind !== 'no_results') throw pageError(first.kind, search.query);

  const want = limit ?? DEFAULTS.similar;
  const raw = [...first.items];
  if (first.kind === 'results' && selectSimilar(raw, base, search).length < want) {
    ctx.progress('reading_more_pages', 'Reading more results.');
    const [more] = await sendToTab<SearchPage[]>(tabId, {
      cmd: 'fetchSearchPages',
      urls: [searchUrl(search, 2)],
      timeoutMs: TIMEOUTS.pageFetch,
    }).catch(() => []);
    ctx.signal.throwIfAborted();
    if (more?.kind === 'results') raw.push(...more.items);
  }

  ctx.progress('ranking', 'Picking the best alternatives.');
  const items: Item[] = rankItems(selectSimilar(raw, base, search), search.maxPrice)
    .slice(0, want)
    .map(({ item, score, reasons }, i) => ({
      ...item,
      rank: i + 1,
      spokenTitle: spokenTitle(item.title),
      score,
      reasons,
    }));
  return {
    status: items.length ? 'ok' : 'empty',
    intent: 'get_similar',
    data: {
      base: { asin: base.asin, title: base.title, spokenTitle: base.spokenTitle, price: base.price },
      query: search.query,
      items,
    },
    summary: similarSummary(base.spokenTitle, items),
  };
};
