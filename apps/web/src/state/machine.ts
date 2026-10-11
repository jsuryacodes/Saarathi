/**
 * The screen's state machine (DESIGN.md "States"): a typed reducer, framework-free and pure.
 *
 *   start → greeting → idle → listening → understanding → working → speaking → idle
 *                                                       ↘ confirming / handoff / error / offline
 *
 * Every event lists the phases it may come from; anything else is ignored, so a late progress message after
 * Esc can't drag the screen back to "working". Each phase owns its payload (the confirm question, the hand-off,
 * the problem…) and loses it on the way out.
 */
import type { Item, Stage } from '@saarathi/extension-client';

export type Phase =
  | 'start'
  | 'greeting'
  | 'idle'
  | 'listening'
  | 'understanding'
  | 'working'
  | 'speaking'
  | 'confirming'
  | 'handoff'
  | 'error'
  | 'offline';
export type Lang = 'te' | 'hi' | 'en';
export type Earcon = 'mic open' | 'mic closed' | 'thinking' | 'done' | 'error' | 'confirm';

export interface Line {
  text: string;
  /** The English the line came from (Saarathi), or what the user's words were understood as. */
  textEn?: string;
  lang: Lang;
}
export interface Caption extends Line {
  who: 'saarathi' | 'user' | 'asks';
}
export interface Turn extends Line {
  who: 'user' | 'saarathi';
}
export interface Table {
  caption: string;
  columns: string[];
  rows: string[][];
  summary_en?: string | null;
}
export type Results =
  | { kind: 'list'; heading: string; items: Item[] }
  | { kind: 'table'; heading: string; table: Table }
  /** The backend's display when there are no structured items: product details, cart, reviews. */
  | { kind: 'bullets'; heading: string; bullets: string[]; links: { href: string; label: string }[] };
export interface Confirm {
  title: string;
  price?: string;
  quantity: number;
}
export interface Handoff {
  kind: 'login_required' | 'captcha' | 'otp';
  prompt: string;
}
export interface Problem {
  title: string;
  detail: string;
  action: 'retry' | 'reload';
}
export interface Step {
  label: string;
  ms: number;
  detail?: string;
}
export interface PipelineTurn {
  n: number;
  heard: Line;
  steps: Step[];
  /** What the model wrote in English beside what the user heard. */
  pairs: { en: string; text: string; lang: Lang }[];
}

export interface AppState {
  phase: Phase;
  caption?: Caption;
  /** Which chunk of the reply is playing (1-based). */
  chunk?: { index: number; total: number };
  progress?: { stage: Stage; message: string };
  confirm?: Confirm;
  handoff?: Handoff;
  problem?: Problem;
  results?: Results;
  turns: Turn[];
  suggestions: string[];
  pipeline: PipelineTurn[];
  lang: Lang;
  langLocked: boolean;
  extension: 'checking' | 'connected' | 'missing' | 'reload';
}

export type Event =
  | { type: 'START' }
  | { type: 'GREET'; line: Line }
  | { type: 'GREETING_DONE' }
  | { type: 'TALK_DOWN' }
  | { type: 'TALK_UP' }
  | { type: 'TEXT'; text: string }
  | { type: 'HEARD'; line: Line }
  | { type: 'PROGRESS'; stage: Stage; message: string }
  | { type: 'SPEAK'; line: Line; index: number; total: number }
  | { type: 'REPLY_DONE'; turn?: Turn }
  | { type: 'ASK_CONFIRM'; confirm: Confirm; line: Line }
  | { type: 'HANDOFF'; handoff: Handoff }
  | { type: 'HANDOFF_CLEARED' }
  | { type: 'FAIL'; problem: Problem }
  | { type: 'OFFLINE'; problem: Problem }
  | { type: 'ONLINE' }
  | { type: 'STOP' }
  | { type: 'RESULTS'; results: Results }
  | { type: 'SUGGEST'; phrases: string[] }
  | { type: 'LANG'; lang: Lang; locked: boolean }
  | { type: 'EXTENSION'; status: AppState['extension'] }
  | { type: 'LOG'; turn: PipelineTurn }
  | { type: 'DEV_SET'; state: AppState };

/** Every phase after Start (nothing happens before the click that unlocks audio and the microphone). */
const STARTED: Phase[] = [
  'greeting',
  'idle',
  'listening',
  'understanding',
  'working',
  'speaking',
  'confirming',
  'handoff',
  'error',
  'offline',
];
const BUSY: Phase[] = ['understanding', 'working', 'speaking', 'confirming', 'handoff'];

/** [phases the event may come from, phase it leads to]. Events not listed only update data. */
const MOVES: Partial<Record<Event['type'], [from: Phase[], to: Phase]>> = {
  START: [['start'], 'greeting'],
  GREET: [['greeting'], 'greeting'],
  GREETING_DONE: [['greeting'], 'idle'],
  // Talking always wins: it interrupts a greeting, a reply, a question or a running task (a new request).
  TALK_DOWN: [STARTED.filter((p) => p !== 'listening'), 'listening'],
  TALK_UP: [['listening'], 'understanding'],
  TEXT: [STARTED.filter((p) => p !== 'listening'), 'understanding'],
  HEARD: [['understanding'], 'understanding'],
  // From speaking too: a "now speaking Hindi" prompt can play while the task starts.
  PROGRESS: [['understanding', 'working', 'speaking'], 'working'],
  SPEAK: [['understanding', 'working', 'speaking', 'handoff'], 'speaking'],
  // A turn can also end without speech (an empty reply, or a request that was dropped).
  REPLY_DONE: [['understanding', 'working', 'speaking'], 'idle'],
  ASK_CONFIRM: [['understanding', 'speaking'], 'confirming'],
  HANDOFF: [['working'], 'handoff'],
  HANDOFF_CLEARED: [['handoff'], 'working'],
  FAIL: [STARTED, 'error'],
  OFFLINE: [STARTED, 'offline'],
  ONLINE: [['offline'], 'idle'],
  STOP: [['greeting', 'listening', 'error', ...BUSY], 'idle'],
};

/** Payload that only makes sense in some phases; it is dropped on leaving them. */
const OWNED: { [K in 'chunk' | 'progress' | 'confirm' | 'handoff' | 'problem']: Phase[] } = {
  chunk: ['speaking'],
  progress: ['working', 'handoff'],
  confirm: ['confirming'],
  handoff: ['handoff'],
  problem: ['error', 'offline'],
};

export const initialState: AppState = {
  phase: 'start',
  turns: [],
  suggestions: [],
  pipeline: [],
  lang: 'en',
  langLocked: false,
  extension: 'checking',
};

export function canHandle(phase: Phase, type: Event['type']): boolean {
  const move = MOVES[type];
  return !move || move[0].includes(phase);
}

export function reduce(state: AppState, event: Event): AppState {
  if (event.type === 'DEV_SET') return event.state;
  const move = MOVES[event.type];
  if (move && !move[0].includes(state.phase)) return state;
  const next: AppState = { ...state, ...update(state, event), phase: move ? move[1] : state.phase };
  for (const [key, phases] of Object.entries(OWNED) as [keyof typeof OWNED, Phase[]][])
    if (!phases.includes(next.phase)) delete next[key];
  return next;
}

/** Telugu or Hindi words carry their language in their script, so a screen reader picks the right voice. */
export const scriptLang = (text: string): Lang | undefined =>
  /[\u0C00-\u0C7F]/.test(text) ? 'te' : /[\u0900-\u097F]/.test(text) ? 'hi' : undefined;

function update(state: AppState, e: Event): Partial<AppState> {
  switch (e.type) {
    case 'TEXT': {
      const line: Line = { text: e.text, lang: scriptLang(e.text) ?? state.lang };
      return { caption: { ...line, who: 'user' }, turns: [...state.turns, { ...line, who: 'user' }] };
    }
    case 'GREET':
      return { caption: { ...e.line, who: 'saarathi' } };
    case 'HEARD':
      return { caption: { ...e.line, who: 'user' }, turns: [...state.turns, { ...e.line, who: 'user' }] };
    case 'PROGRESS':
      return { progress: { stage: e.stage, message: e.message } };
    case 'SPEAK':
      return { caption: { ...e.line, who: 'saarathi' }, chunk: { index: e.index, total: e.total } };
    case 'REPLY_DONE':
      return e.turn ? { turns: [...state.turns, e.turn] } : {};
    case 'ASK_CONFIRM':
      return { confirm: e.confirm, caption: { ...e.line, who: 'asks' } };
    case 'HANDOFF':
      return { handoff: e.handoff };
    case 'FAIL':
    case 'OFFLINE':
      return { problem: e.problem };
    case 'RESULTS':
      return { results: e.results };
    case 'SUGGEST':
      return { suggestions: e.phrases };
    case 'LANG':
      return { lang: e.lang, langLocked: e.locked };
    case 'EXTENSION':
      return { extension: e.status };
    case 'LOG':
      return { pipeline: [...state.pipeline.filter((t) => t.n !== e.turn.n), e.turn] };
    default:
      return {};
  }
}

/**
 * What each phase shows on the talk key, announces to screen readers and plays on entry (DESIGN.md "States").
 * Not here: `done` plays when a reply finishes (not on every return to idle), and the `thinking` tick loops while
 * understanding or working for more than 1.5 s.
 */
export const SPEC: Record<Phase, { key: string; sub: string; announce: string; earcon?: Earcon }> = {
  start: { key: 'Start Saarathi', sub: '', announce: '' },
  greeting: { key: 'Saying hello', sub: 'Press any key to skip', announce: 'Saarathi is saying hello' },
  idle: { key: 'Hold Space to talk', sub: 'or click once to start, again to send', announce: 'Ready' },
  listening: { key: 'Listening…', sub: 'Let go of Space to send', announce: 'Listening', earcon: 'mic open' },
  understanding: {
    key: 'Thinking…',
    sub: 'Working out what you asked',
    announce: 'Thinking',
    earcon: 'mic closed',
  },
  working: { key: 'Searching Amazon…', sub: '', announce: 'Working on Amazon' },
  speaking: { key: 'Speaking', sub: 'Space or Esc stops', announce: 'Speaking' },
  confirming: {
    key: 'Hold Space to answer',
    sub: 'Say yes or no',
    announce: 'Waiting for your yes or no',
    earcon: 'confirm',
  },
  handoff: {
    key: 'Hold Space to talk',
    sub: 'Saarathi carries on after you finish',
    announce: 'Waiting for you on Amazon',
    earcon: 'confirm',
  },
  error: {
    key: 'Hold Space to talk',
    sub: 'Or press Space to try again',
    announce: 'Problem',
    earcon: 'error',
  },
  offline: {
    key: 'Hold Space to talk',
    sub: 'Saarathi will try again when you do',
    announce: 'Problem: no connection',
    earcon: 'error',
  },
};

/** The talk key's word while working depends on what the extension is doing. */
export function workingWord(stage: Stage | undefined): string {
  if (stage === 'opening_product' || stage === 'reading_details') return 'Reading the product…';
  if (stage === 'adding_to_cart' || stage === 'verifying' || stage === 'awaiting_user')
    return 'Adding to your cart…';
  return 'Searching Amazon…';
}

/** The stage track shown while working: the steps of the task the current stage belongs to. */
const TRACKS: { stages: Stage[]; label: string }[][] = [
  [
    { stages: ['opening_site'], label: 'Opening Amazon' },
    { stages: ['searching'], label: 'Searching' },
    { stages: ['reading_results', 'reading_more_pages'], label: 'Reading results' },
    { stages: ['ranking', 'done'], label: 'Picking the best' },
  ],
  [
    { stages: ['opening_product'], label: 'Opening the product' },
    { stages: ['reading_details', 'done'], label: 'Reading the details' },
  ],
  [
    { stages: ['awaiting_user'], label: 'Checking with you' },
    { stages: ['adding_to_cart'], label: 'Adding to cart' },
    { stages: ['verifying', 'done'], label: 'Checking the cart' },
  ],
];
export function trackFor(stage: Stage): { label: string; status: 'done' | 'now' | 'next' }[] {
  const track = TRACKS.find((t) => t.some((s) => s.stages.includes(stage))) ?? TRACKS[0]!;
  const at = track.findIndex((s) => s.stages.includes(stage));
  return track.map((s, i) => ({ label: s.label, status: i < at ? 'done' : i === at ? 'now' : 'next' }));
}
