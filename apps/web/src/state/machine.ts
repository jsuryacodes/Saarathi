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
  who: 'saarathi' | 'user';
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
export interface Progress {
  command: string;
  stage: Stage;
  message: string;
  lang: Lang;
}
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
  /** What the extension is doing: the command it runs, its stage and the line spoken for it (in `lang`). */
  progress?: Progress;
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
  /** Hands-free: the microphone is on and voice detection decides when the user talks. */
  handsfree: boolean;
  /** The shopping-mode choice is open (start of a session, until chosen or a request is made). */
  choosing?: boolean;
  /** Saarathi's lines since the user last spoke, for the screen reader when it reads replies. */
  said: Line[];
}

export type Event =
  | { type: 'START' }
  | { type: 'GREET'; line: Line }
  | { type: 'GREETING_DONE' }
  | { type: 'TALK_DOWN' }
  | { type: 'TALK_UP' }
  | { type: 'TEXT'; text: string }
  | { type: 'HEARD'; line: Line }
  | ({ type: 'PROGRESS' } & Progress)
  | { type: 'SPEAK'; line: Line; index: number; total: number }
  | { type: 'REPLY_DONE'; turn?: Turn }
  | { type: 'ASK_CONFIRM'; confirm: Confirm }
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
  | { type: 'HANDSFREE'; on: boolean }
  | { type: 'CHOOSING'; on: boolean }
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

/** Phases that wait on the user or show a problem: Saarathi's words update in them without leaving them. */
const HOLDING: Phase[] = ['confirming', 'handoff', 'error', 'offline'];

/**
 * [phases the event may come from, phase it leads to, phases where it applies but stays put]. Events not listed only
 * update data.
 */
const MOVES: Partial<Record<Event['type'], [from: Phase[], to: Phase, stay?: Phase[]]>> = {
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
  // From idle too: Saarathi can speak up by itself (the extension needs a reload).
  SPEAK: [['idle', 'understanding', 'working', 'speaking'], 'speaking', HOLDING],
  // A turn can also end without speech (an empty reply, or a request that was dropped).
  REPLY_DONE: [['understanding', 'working', 'speaking'], 'idle', HOLDING],
  // The backend's add-to-cart question (with the understanding), or Amazon's own (while working).
  ASK_CONFIRM: [['understanding', 'working', 'speaking'], 'confirming'],
  HANDOFF: [['understanding', 'working'], 'handoff'],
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
  handsfree: false,
  said: [],
};

export function canHandle(phase: Phase, type: Event['type']): boolean {
  const move = MOVES[type];
  return !move || move[0].includes(phase) || !!move[2]?.includes(phase);
}

export function reduce(state: AppState, event: Event): AppState {
  if (event.type === 'DEV_SET') return event.state;
  if (!canHandle(state.phase, event.type)) return state;
  const move = MOVES[event.type];
  const phase = move && move[0].includes(state.phase) ? move[1] : state.phase;
  const next: AppState = { ...state, ...update(state, event), phase };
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
      return {
        caption: { ...line, who: 'user' },
        turns: [...state.turns, { ...line, who: 'user' }],
        said: [],
      };
    }
    case 'TALK_DOWN':
      return { said: [] };
    case 'GREET':
      return { caption: { ...e.line, who: 'saarathi' }, said: [...state.said, e.line] };
    case 'HEARD':
      return { caption: { ...e.line, who: 'user' }, turns: [...state.turns, { ...e.line, who: 'user' }] };
    case 'PROGRESS':
      return { progress: { command: e.command, stage: e.stage, message: e.message, lang: e.lang } };
    case 'SPEAK':
      return {
        caption: { ...e.line, who: 'saarathi' },
        chunk: { index: e.index, total: e.total },
        said: [...state.said, e.line],
      };
    case 'REPLY_DONE':
      return e.turn ? { turns: [...state.turns, e.turn] } : {};
    case 'ASK_CONFIRM':
      return { confirm: e.confirm };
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
    case 'HANDSFREE':
      return { handsfree: e.on };
    case 'CHOOSING':
      return { choosing: e.on };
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

/**
 * Hands-free: the microphone is always on and talking interrupts, so the key's words change where Space used to
 * mean "talk". Space still silences Saarathi.
 */
const HANDSFREE: Partial<Record<Phase, { key?: string; sub?: string }>> = {
  greeting: { sub: 'Just talk, or press any key to skip' },
  idle: { key: 'Listening for your voice', sub: 'Just talk' },
  listening: { sub: 'Pause when you are done' },
  speaking: { sub: 'Talk, or press Space, to interrupt' },
  confirming: { key: 'Say yes or no', sub: 'Or press Y or N' },
  handoff: { key: 'Listening for your voice' },
  error: { key: 'Listening for your voice', sub: 'Just talk to try again' },
  offline: { key: 'Listening for your voice' },
};
/** The talk key's words and announcement for a phase, in push to talk or hands-free. */
export const specFor = (phase: Phase, handsfree: boolean) =>
  handsfree ? { ...SPEC[phase], ...HANDSFREE[phase] } : SPEC[phase];

/** The talk key's word while working: what the extension's command is doing. */
const WORKING: Record<string, string> = {
  search_product: 'Searching Amazon…',
  get_product_details: 'Reading the product…',
  add_to_cart: 'Adding to your cart…',
  get_cart: 'Reading your cart…',
};
export const workingWord = (command: string | undefined) => WORKING[command ?? ''] ?? 'Working on Amazon…';

/** The stage track shown while working: the steps of the command, from the extension's stages. */
const TRACKS: Record<string, { stages: Stage[]; label: string }[]> = {
  search_product: [
    { stages: ['opening_site'], label: 'Opening Amazon' },
    { stages: ['searching'], label: 'Searching' },
    { stages: ['reading_results', 'reading_more_pages'], label: 'Reading results' },
    { stages: ['ranking', 'reading_details', 'done'], label: 'Picking the best' },
  ],
  get_product_details: [
    { stages: ['opening_product'], label: 'Opening the product' },
    { stages: ['reading_details', 'done'], label: 'Reading the details' },
  ],
  add_to_cart: [
    { stages: ['opening_product', 'awaiting_user'], label: 'Opening the product' },
    { stages: ['adding_to_cart'], label: 'Adding to cart' },
    { stages: ['verifying', 'done'], label: 'Checking the cart' },
  ],
  get_cart: [
    { stages: ['opening_site'], label: 'Opening your cart' },
    { stages: ['reading_results', 'done'], label: 'Reading your cart' },
  ],
};
export function trackFor({
  command,
  stage,
}: Pick<Progress, 'command' | 'stage'>): { label: string; status: 'done' | 'now' | 'next' }[] {
  const track = TRACKS[command] ?? [];
  const at = track.findIndex((s) => s.stages.includes(stage));
  return track.map((s, i) => ({ label: s.label, status: i < at ? 'done' : i === at ? 'now' : 'next' }));
}

/**
 * The talk key's words in Telugu and Hindi (decision 2 after W1), keyed by the English. Written for this page and
 * still to be checked by a native speaker; the Hindi avoids gendered first-person verbs, like the backend's lines.
 */
const WORDS: Record<string, { te: string; hi: string }> = {
  'Saying hello': { te: 'నమస్కారం చెబుతున్నాను', hi: 'नमस्ते कहा जा रहा है' },
  'Press any key to skip': { te: 'దాటవేయడానికి ఏదైనా కీ నొక్కండి', hi: 'छोड़ने के लिए कोई भी कुंजी दबाइए' },
  'Hold Space to talk': { te: 'మాట్లాడటానికి స్పేస్ నొక్కి పట్టుకోండి', hi: 'बोलने के लिए स्पेस दबाकर रखिए' },
  'or click once to start, again to send': {
    te: 'లేదా ఒకసారి నొక్కి మొదలుపెట్టండి, మళ్ళీ నొక్కి పంపండి',
    hi: 'या एक बार दबाकर शुरू कीजिए, फिर दबाकर भेजिए',
  },
  'Listening…': { te: 'వింటున్నాను…', hi: 'सुना जा रहा है…' },
  'Let go of Space to send': { te: 'పంపడానికి స్పేస్ వదలండి', hi: 'भेजने के लिए स्पेस छोड़िए' },
  'Thinking…': { te: 'ఆలోచిస్తున్నాను…', hi: 'सोचा जा रहा है…' },
  'Working out what you asked': { te: 'మీరు అడిగింది అర్థం చేసుకుంటున్నాను', hi: 'आपकी बात समझी जा रही है' },
  Speaking: { te: 'మాట్లాడుతున్నాను', hi: 'बोला जा रहा है' },
  'Space or Esc stops': { te: 'ఆపడానికి స్పేస్ లేదా Esc', hi: 'रोकने के लिए स्पेस या Esc' },
  'Hold Space to answer': {
    te: 'జవాబుకు స్పేస్ నొక్కి పట్టుకోండి',
    hi: 'जवाब देने के लिए स्पेस दबाकर रखिए',
  },
  'Say yes or no': { te: 'అవును లేదా వద్దు అని చెప్పండి', hi: 'हाँ या ना कहिए' },
  'Saarathi carries on after you finish': {
    te: 'మీరు పూర్తి చేశాక సారథి కొనసాగిస్తుంది',
    hi: 'आपके पूरा करने के बाद सारथी आगे बढ़ेगा',
  },
  'Or press Space to try again': {
    te: 'లేదా మళ్ళీ ప్రయత్నించడానికి స్పేస్ నొక్కండి',
    hi: 'या फिर कोशिश के लिए स्पेस दबाइए',
  },
  'Saarathi will try again when you do': {
    te: 'మీరు అడిగినప్పుడు సారథి మళ్ళీ ప్రయత్నిస్తుంది',
    hi: 'आपके कहने पर सारथी फिर कोशिश करेगा',
  },
  'Listening for your voice': { te: 'మీ మాట కోసం వింటున్నాను', hi: 'आपकी आवाज़ सुनी जा रही है' },
  'Just talk': { te: 'మాట్లాడండి చాలు', hi: 'बस बोलिए' },
  'Just talk, or press any key to skip': {
    te: 'మాట్లాడండి, లేదా దాటవేయడానికి ఏదైనా కీ నొక్కండి',
    hi: 'बस बोलिए, या छोड़ने के लिए कोई कुंजी दबाइए',
  },
  'Pause when you are done': { te: 'పూర్తయ్యాక ఆగండి', hi: 'बात पूरी होने पर रुकिए' },
  'Talk, or press Space, to interrupt': {
    te: 'ఆపడానికి మాట్లాడండి లేదా స్పేస్ నొక్కండి',
    hi: 'रोकने के लिए बोलिए या स्पेस दबाइए',
  },
  'Or press Y or N': { te: 'లేదా Y లేదా N నొక్కండి', hi: 'या Y या N दबाइए' },
  'Just talk to try again': { te: 'మళ్ళీ ప్రయత్నించడానికి మాట్లాడండి', hi: 'फिर कोशिश के लिए बस बोलिए' },
  'Searching Amazon…': { te: 'అమెజాన్‌లో వెతుకుతున్నాను…', hi: 'अमेज़न पर खोज जारी है…' },
  'Reading the product…': { te: 'ఉత్పత్తి వివరాలు చదువుతున్నాను…', hi: 'उत्पाद की जानकारी पढ़ी जा रही है…' },
  'Adding to your cart…': { te: 'మీ కార్ట్‌లో చేరుస్తున్నాను…', hi: 'आपके कार्ट में जोड़ा जा रहा है…' },
  'Reading your cart…': { te: 'మీ కార్ట్ చదువుతున్నాను…', hi: 'आपका कार्ट पढ़ा जा रहा है…' },
  'Working on Amazon…': { te: 'అమెజాన్‌లో పని చేస్తున్నాను…', hi: 'अमेज़न पर काम जारी है…' },
};
/** One of the talk key's English words in the user's language, with the language it ended up in. */
export function inLang(text: string, lang: Lang): { text: string; lang: Lang } {
  const t = lang === 'en' ? undefined : WORDS[text]?.[lang];
  return t ? { text: t, lang } : { text, lang: 'en' };
}
