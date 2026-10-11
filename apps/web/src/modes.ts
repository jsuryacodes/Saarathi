/**
 * Shopping modes (backend/BACKEND.md §2), chosen at the start of every session by voice or by ticking, more than one
 * allowed. Each mode is a set of existing settings, all adjustable afterwards:
 *
 *   1 voice   Voice-first support (blind, low vision): Saarathi's own voice reads every reply.
 *   2 motor   Easy control, hands-free (hand tremors): no key to hold.
 *   3 guided  Guide and easy to read (older adults): older-adult mode, 150% text, slower speech.
 */
import type { ShoppingMode } from '@saarathi/voice-client';
import type { Settings } from './settings';

export type Modes = Record<ShoppingMode, boolean>;
export const NO_MODES: Modes = { voice: false, motor: false, guided: false };

/** As shown and spoken: the `choose_modes` prompt uses the same numbers. */
export const MODE_OPTIONS: { mode: ShoppingMode; n: number; title: string; te: string; hi: string }[] = [
  { mode: 'voice', n: 1, title: 'Voice-first support', te: 'వాయిస్ సహాయం', hi: 'आवाज़ से खरीदारी' },
  {
    mode: 'motor',
    n: 2,
    title: 'Easy control and hands-free',
    te: 'సులభ నియంత్రణ, హ్యాండ్స్ ఫ్రీ',
    hi: 'आसान नियंत्रण, हैंड्स फ्री',
  },
  {
    mode: 'guided',
    n: 3,
    title: 'Guide and easy to read',
    te: 'గైడ్, సులభంగా చదవడం',
    hi: 'मार्गदर्शन, आसानी से पढ़ना',
  },
];

export const modesFrom = (list: readonly ShoppingMode[]): Modes => ({
  voice: list.includes('voice'),
  motor: list.includes('motor'),
  guided: list.includes('guided'),
});

/** The settings a choice implies. Choosing a mode switches its settings on; un-choosing it puts them back. */
export function applyModes(s: Settings, next: Modes): Settings {
  const was = s.modes;
  const out: Settings = { ...s, modes: { ...next } };
  if (next.motor) out.talkMode = 'handsfree';
  else if (was.motor) out.talkMode = 'push';
  if (next.guided) {
    out.ageing = true;
    out.textSize = 1.5;
    out.speed = Math.min(s.speed, 0.85);
  } else if (was.guided) {
    out.ageing = false;
    out.textSize = 1;
    out.speed = 1;
  }
  if (next.voice) out.srReadsReplies = false;
  return out;
}
