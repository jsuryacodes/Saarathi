/**
 * Shopping modes, chosen at the start of every session (by voice or by clicking), more than one allowed:
 *
 *   1 voice   Voice-first support (blind, low vision): Saarathi speaks everything and listens.
 *   2 motor   Easy control and hands-free shopping (hand tremors): no key to hold, large tremor-safe buttons.
 *   3 guided  Guide and easy-to-read shopping (older adults): large text and icons, slower speech, a step-by-step
 *             purchase guide, plain-language summary cards.
 *
 * Also the plain-language helpers for the summary cards and the guide. Pure functions: tested in modes.test.ts.
 */
import type { Item } from '@saarathi/extension-client';
import type { ShoppingMode } from '@saarathi/voice-client';
import type { Settings } from './settings';
import type { Table } from './state/machine';

export type Modes = Record<ShoppingMode, boolean>;
export const NO_MODES: Modes = { voice: false, motor: false, guided: false };

/** The options as they are shown and spoken (backend/app/fixed_prompts.py `choose_modes` uses the same numbers). */
export const MODE_OPTIONS: {
  mode: ShoppingMode;
  n: number;
  title: string;
  te: string;
  hi: string;
  detail: string;
}[] = [
  {
    mode: 'voice',
    n: 1,
    title: 'Voice-first support',
    te: 'వాయిస్ సహాయం',
    hi: 'आवाज़ से खरीदारी',
    detail: 'Saarathi speaks everything and listens to you. For blind and low-vision shoppers.',
  },
  {
    mode: 'motor',
    n: 2,
    title: 'Easy control and hands-free shopping',
    te: 'సులభ నియంత్రణ, హ్యాండ్స్ ఫ్రీ షాపింగ్',
    hi: 'आसान नियंत्रण, हैंड्स फ्री खरीदारी',
    detail: 'No key to hold: just talk. Large buttons that ignore a shaky second tap. For hand tremors.',
  },
  {
    mode: 'guided',
    n: 3,
    title: 'Guide and easy-to-read shopping',
    te: 'గైడ్, సులభంగా చదివే షాపింగ్',
    hi: 'मार्गदर्शन, आसानी से पढ़ने वाली खरीदारी',
    detail: 'Large text and icons, slower speech, help at every step, and short summary cards.',
  },
];

export const modesFrom = (list: readonly ShoppingMode[]): Modes => ({
  voice: list.includes('voice'),
  motor: list.includes('motor'),
  guided: list.includes('guided'),
});
export const chosenModes = (m: Modes): ShoppingMode[] => MODE_OPTIONS.map((o) => o.mode).filter((k) => m[k]);

/** Guided speech speed: slower than normal, and slower than the older-adult cap (0.9). */
export const GUIDED_SPEED = 0.85;

/**
 * The settings a choice of modes implies. Choosing a mode switches its settings on; un-choosing it puts back the
 * defaults it changed. Everything stays adjustable in Settings afterwards.
 */
export function applyModes(s: Settings, next: Modes): Settings {
  const was = s.modes;
  const out: Settings = { ...s, modes: { ...next } };
  if (next.motor) out.talkMode = 'handsfree';
  else if (was.motor) out.talkMode = 'push';
  if (next.guided) {
    out.ageing = true;
    out.textSize = 1.5;
    out.speed = Math.min(s.speed, GUIDED_SPEED);
  } else if (was.guided) {
    out.ageing = false;
    out.textSize = 1;
    out.speed = 1;
  }
  // Voice-first: Saarathi's own voice reads every reply.
  if (next.voice) out.srReadsReplies = false;
  return out;
}

/** Large, tremor-safe controls: for easy control, and for guided shopping (large text and icons). */
export const largeControls = (s: Pick<Settings, 'modes'>) => s.modes.motor || s.modes.guided;

// ─── Plain language ─────────────────────────────────────────────────────────

export const rupees = (n: number) => `₹${Math.round(n).toLocaleString('en-IN')}`;
const count = (n: number) => n.toLocaleString('en-IN');

/** A star rating in words a first-time online shopper understands. */
export function ratingWords(r: number | undefined): string {
  if (r === undefined) return 'Not rated yet';
  if (r >= 4.3) return 'Very good. Most buyers like it.';
  if (r >= 4) return 'Good. Most buyers are happy.';
  if (r >= 3.5) return 'Okay. Some buyers had problems.';
  return 'Mixed. Many buyers are not happy.';
}

export interface SummaryLine {
  label: string;
  text: string;
}

/** One product as a few plain lines: what it costs, what buyers think, how many bought it, why it is here. */
export function productSummary(it: Item): SummaryLine[] {
  const lines: SummaryLine[] = [];
  if (it.price) {
    const save = it.mrp && it.mrp > it.price.amount ? ` (you save ${rupees(it.mrp - it.price.amount)})` : '';
    lines.push({ label: 'Price', text: `${rupees(it.price.amount)}${save}` });
  } else lines.push({ label: 'Price', text: 'Not shown. Open it on Amazon to see.' });
  lines.push({
    label: 'Buyers say',
    text:
      it.rating === undefined
        ? ratingWords(undefined)
        : `${ratingWords(it.rating)} ${it.rating.toFixed(1)} out of 5.`,
  });
  if (it.reviewCount !== undefined) lines.push({ label: 'Reviews', text: `${count(it.reviewCount)} people` });
  const why = it.reasons.filter((r) => !/^rated /i.test(r))[0];
  if (why) lines.push({ label: 'Why it is here', text: why.charAt(0).toUpperCase() + why.slice(1) });
  if (it.isSponsored) lines.push({ label: 'Note', text: 'This is an advertisement on Amazon.' });
  return lines;
}

const amount = (s: string) => {
  const m = s.replace(/,/g, '').match(/\d+(\.\d+)?/);
  return m ? Number(m[0]) : undefined;
};

export interface CompareSummary {
  /** One card per product: its name and every row of the table, as label and value. */
  products: { name: string; lines: SummaryLine[] }[];
  /** "Lower price: …", "Better rated: …", in plain words. */
  verdict: string[];
}

/**
 * The comparison table as plain cards, all at once: one per product, plus who is cheaper and who is better rated.
 * Works from the backend's `display.table` alone (columns: ['', name1, name2…], rows: [label, value1, value2…]).
 */
export function compareSummary(t: Table): CompareSummary {
  const names = t.columns.slice(1);
  const products = names.map((name, i) => ({
    name,
    lines: t.rows.map((r) => ({ label: r[0] ?? '', text: r[i + 1] ?? '' })),
  }));
  const row = (re: RegExp) => t.rows.find((r) => re.test(r[0] ?? ''));
  const verdict: string[] = [];
  const price = row(/price|cost/i);
  if (price && names.length >= 2) {
    const v = names.map((_, i) => amount(price[i + 1] ?? ''));
    if (v.every((x) => x !== undefined)) {
      const lo = Math.min(...(v as number[]));
      const hi = Math.max(...(v as number[]));
      const i = v.indexOf(lo);
      verdict.push(
        lo === hi
          ? 'Same price.'
          : `Lower price: ${names[i]}, ${rupees(hi - lo)} less than the ${names.length > 2 ? 'dearest' : 'other'}.`,
      );
    }
  }
  const rating = row(/rating|stars|buyers/i);
  if (rating && names.length >= 2) {
    const v = names.map((_, i) => amount(rating[i + 1] ?? ''));
    if (v.every((x) => x !== undefined && x <= 5)) {
      const best = Math.max(...(v as number[]));
      const top = names.filter((_, i) => v[i] === best);
      verdict.push(
        top.length > 1 ? 'Buyers rate them the same.' : `Better rated: ${top[0]}, ${best} out of 5.`,
      );
    }
  }
  if (t.summary_en) verdict.push(t.summary_en);
  return { products, verdict };
}

// ─── The purchase guide ─────────────────────────────────────────────────────

export interface GuideStep {
  title: string;
  /** What to say for this step (a "You can say" phrase, sent when its button is pressed). */
  say?: string;
  note?: string;
}

export const GUIDE: GuideStep[] = [
  { title: 'Find a product', say: 'Phones under 15,000', note: 'Say what you want and your budget.' },
  { title: 'Hear about one', say: 'Tell me about number 1', note: 'Pick one by its number.' },
  {
    title: 'Add it to your cart',
    say: 'Add it to my cart',
    note: 'Saarathi asks first. Nothing is added until you say yes.',
  },
  { title: 'Check your cart', say: 'What is in my cart?' },
  {
    title: 'Pay on Amazon yourself',
    note: 'Saarathi never pays. Open your cart on Amazon.in, or ask someone you trust to help.',
  },
];

/** Which guide step comes next, from the last thing the user asked (0-based). */
export function guideStep(intent: string | undefined): number {
  switch (intent) {
    case 'search':
    case 'similar':
      return 1;
    case 'product_details':
    case 'reviews':
    case 'compare':
    case 'add_to_cart':
      return 2;
    case 'confirm':
      return 3;
    case 'get_cart':
      return 4;
    default:
      return 0;
  }
}
