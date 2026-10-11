/**
 * User settings (brief §7), saved per browser. Storage can be missing, full, blocked or hand-edited, so every read
 * and write is guarded and every field is checked: a bad value falls back to its default, never breaks the page.
 */
import { NO_MODES, type Modes } from './modes';
import type { Lang } from './state/machine';

export interface Settings {
  talkMode: 'push' | 'handsfree';
  /** Playback rate, 0.75–1.5. */
  speed: number;
  voice: 'female' | 'male';
  /** Backend mode.simpler: very simple words. */
  simpler: boolean;
  /** Backend mode.ageing: fewer options, shorter sentences; also larger text here. */
  ageing: boolean;
  textSize: 1 | 1.25 | 1.5;
  theme: 'system' | 'light' | 'dark';
  showEnglish: boolean;
  /** Saarathi stays quiet and the captions go to the screen reader instead. */
  srReadsReplies: boolean;
  /** Earcon volume, 0–1. */
  earconVolume: number;
  language: 'auto' | Lang;
  /** The shopping modes chosen at the start (modes.ts). Remembered, and offered again pre-ticked next time. */
  modes: Modes;
}

export const DEFAULTS: Settings = {
  talkMode: 'push',
  speed: 1,
  voice: 'female',
  simpler: false,
  ageing: false,
  textSize: 1,
  theme: 'system',
  showEnglish: true,
  srReadsReplies: false,
  earconVolume: 0.6,
  language: 'auto',
  // Nothing chosen yet: the first session starts as plain voice-first.
  modes: { ...NO_MODES, voice: true },
};

export const SPEED = { min: 0.75, max: 1.5 } as const;
const KEY = 'saarathi.web.settings';

const oneOf = <T>(v: unknown, ok: readonly T[], d: T): T => (ok.includes(v as T) ? (v as T) : d);
const between = (v: unknown, min: number, max: number, d: number) =>
  typeof v === 'number' && v >= min && v <= max ? v : d;
const bool = (v: unknown, d: boolean) => (typeof v === 'boolean' ? v : d);

export function parseSettings(raw: unknown): Settings {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const d = DEFAULTS;
  return {
    talkMode: oneOf(r.talkMode, ['push', 'handsfree'] as const, d.talkMode),
    speed: between(r.speed, SPEED.min, SPEED.max, d.speed),
    voice: oneOf(r.voice, ['female', 'male'] as const, d.voice),
    simpler: bool(r.simpler, d.simpler),
    ageing: bool(r.ageing, d.ageing),
    textSize: oneOf(r.textSize, [1, 1.25, 1.5] as const, d.textSize),
    theme: oneOf(r.theme, ['system', 'light', 'dark'] as const, d.theme),
    showEnglish: bool(r.showEnglish, d.showEnglish),
    srReadsReplies: bool(r.srReadsReplies, d.srReadsReplies),
    earconVolume: between(r.earconVolume, 0, 1, d.earconVolume),
    language: oneOf(r.language, ['auto', 'te', 'hi', 'en'] as const, d.language),
    modes: parseModes(r.modes, d.modes),
  };
}

function parseModes(v: unknown, d: Modes): Modes {
  if (!v || typeof v !== 'object') return { ...d };
  const m = v as Record<string, unknown>;
  return { voice: bool(m.voice, d.voice), motor: bool(m.motor, d.motor), guided: bool(m.guided, d.guided) };
}

export function loadSettings(
  storage: Pick<Storage, 'getItem'> | undefined = globalThis.localStorage,
): Settings {
  try {
    return parseSettings(JSON.parse(storage?.getItem(KEY) ?? '{}'));
  } catch {
    return { ...DEFAULTS };
  }
}

export function saveSettings(
  s: Settings,
  storage: Pick<Storage, 'setItem'> | undefined = globalThis.localStorage,
) {
  try {
    storage?.setItem(KEY, JSON.stringify(s));
  } catch {
    // Private window or storage full: the settings still apply, they just won't be remembered.
  }
}

/** Older-adult mode never shows text smaller than 125%. */
export const textScale = (s: Settings) => (s.ageing ? Math.max(s.textSize, 1.25) : s.textSize);
/** Older-adult mode speaks a little slower. */
export const speechRate = (s: Settings) => (s.ageing ? Math.min(s.speed, 0.9) : s.speed);
