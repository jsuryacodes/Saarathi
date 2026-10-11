/**
 * Connects the voice turn loop (@saarathi/voice-client's agent: backend, extension, audio) to the screen's state
 * machine, and the screen's controls back to it. Framework-free: React only renders the state and calls these
 * actions, and the tests drive it with a fake agent.
 */
import type {
  ClientErrorCode,
  Item,
  Price,
  ProductDetails,
  SaarathiClient,
  TaskResultPayload,
} from '@saarathi/extension-client';
import type {
  Earcons,
  Listener,
  ListenerEvents,
  LogEntry,
  PushToTalk,
  ShoppingMode,
  VoiceAgent,
} from '@saarathi/voice-client';
import { MODE_OPTIONS } from '../modes';
import { speechRate, type Settings } from '../settings';
import {
  scriptLang,
  type AppState,
  type Confirm,
  type Event,
  type Lang,
  type Line,
  type PipelineTurn,
  type Problem,
  type Step,
} from '../state/machine';

export interface Voice {
  /** The Start click: session, microphone permission, greeting. */
  start(): Promise<void>;
  /** Space down, or the first click: stops whatever is playing or running and records. */
  talkDown(): void;
  /** Space up, or the second click: sends the recording. */
  talkUp(): void;
  /** Esc: stop talking, cancel the task and the turn. */
  stop(): void;
  /** Typed input, a "You can say" phrase, or Yes / No. */
  say(text: string): void;
  /** The "Start shopping" click on the shopping-mode choice: sends the ticked numbers, like a spoken answer. */
  finishChoosing(modes: ShoppingMode[]): void;
  /** R: the last answer again, from its cached audio. */
  repeat(): void;
  /** Speaks an English line in the session language when nothing else is going on (the shortcut help). */
  tell(textEn: string): void;
  apply(settings: Settings): void;
  destroy(): Promise<void>;
}

/** What the page's controls can do. */
export type Actions = Pick<Voice, 'talkDown' | 'talkUp' | 'stop' | 'say' | 'finishChoosing'>;

export interface VoiceDeps {
  agent: VoiceAgent;
  ptt: PushToTalk;
  earcons: Earcons;
  extension: Pick<SaarathiClient, 'isInstalled' | 'onStatus'>;
  /** Hands-free: the microphone with voice detection. Made the first time hands-free is on. */
  vad: (events: ListenerEvents) => Listener;
  dispatch: (e: Event) => void;
  /** Settings changed by voice ("slower", "Hindi"), to save and show. */
  onSettings: (patch: Partial<Settings>) => void;
  /** Start every session with the shopping-mode choice (modes.ts). */
  chooseModes?: boolean;
  /** The modes the user said ("one and three"); [] = "done", keep what is ticked. */
  onModes?: (modes: ShoppingMode[]) => void;
}

const FIRST = ['Phones under 15,000', 'Earphones under 2,000', 'What can you do?'];
/** While choosing shopping modes: answers the backend reads in code (backend/app/services/modes.py). */
const CHOOSE = ['One', 'Two and three', 'All three'];
/** Intents that don't end the mode choice: the user is still deciding. Any other request does (with what's ticked). */
const STILL_CHOOSING = ['clarify', 'repeat', 'help', 'set_speed', 'change_language', 'explain_simpler'];
const SUGGESTIONS: Record<string, string[]> = {
  search: ['Tell me more about the second one', 'Compare the first two', 'Slower'],
  similar: ['Tell me more about the first one', 'Compare the first two', 'Repeat that'],
  product_details: ['Add it to my cart', 'How are the reviews?', 'Repeat that'],
  reviews: ['Add it to my cart', 'Show similar ones', 'Repeat that'],
  compare: ['Add the first one to my cart', 'Tell me more about the first one', 'Repeat that'],
  add_to_cart: ['Yes', 'No', 'Repeat that'],
  confirm: ['What is in my cart?', 'Phones under 15,000', 'Repeat that'],
  get_cart: ['Phones under 15,000', 'Repeat that', 'What can you do?'],
};

export const OFFLINE: Problem = {
  title: 'Saarathi’s server isn’t answering',
  detail: 'Check that this computer is online and the Saarathi server is running. Your conversation is kept.',
  action: 'retry',
};
export const MIC: Problem = {
  title: 'Can’t use the microphone',
  detail:
    'Allow the microphone for this page (the icon in Chrome’s address bar), then press Space. You can also type below.',
  action: 'retry',
};
export const EXTENSION_MISSING: Problem = {
  title: 'The Saarathi extension isn’t installed',
  detail:
    'Saarathi needs its Chrome extension to search Amazon. Ask a helper to install it, then reload this page.',
  action: 'reload',
};
const EXTENSION_GONE: Problem = {
  title: 'Can’t reach the Saarathi extension',
  detail: 'Check it is installed and turned on in Chrome’s extensions page, then reload this page.',
  action: 'reload',
};
export const EXTENSION_UPDATED: Problem = {
  title: 'Saarathi was updated',
  detail: 'Reload this page to connect to the new version. Your settings are kept.',
  action: 'reload',
};
/** What Saarathi says about the extension (INTEGRATION.md §6), in the session language. */
const SAY_MISSING =
  'To shop on Amazon I need the Saarathi Chrome extension. Please ask a helper to install it, then reload this page.';
const SAY_UPDATED = 'Saarathi was updated. Please reload this page.';

const retry = (title: string, detail: string): Problem => ({ title, detail, action: 'retry' });
/**
 * What each extension error leaves on screen once Saarathi has said it (the backend speaks a line for every code,
 * INTEGRATION.md §5). null: an answer rather than a problem (stopped, declined, nothing found, out of stock, can't do
 * that yet, no answer), so the spoken reply is enough.
 */
export const TASK_PROBLEMS: Record<ClientErrorCode, Problem | null> = {
  CANCELLED: null,
  USER_DECLINED: null,
  USER_TIMEOUT: null,
  NO_RESULTS: null,
  PRODUCT_UNAVAILABLE: null,
  UNSUPPORTED_INTENT: null,
  TIMEOUT: retry('Amazon is taking too long', 'Amazon is sometimes slow. Press Space and ask again.'),
  NAVIGATION_FAILED: retry(
    'Couldn’t open Amazon',
    'Check that this computer is online, then press Space and ask again.',
  ),
  PARSE_FAILED: retry('Couldn’t read the Amazon page', 'Press Space and ask again.'),
  LOGIN_REQUIRED: retry(
    'Amazon wants you to sign in',
    'Sign in on the Amazon tab, or ask a sighted helper to, then press Space and ask again.',
  ),
  CAPTCHA: retry(
    'Amazon is showing a security check',
    'A sighted helper may need to complete it on the Amazon tab. Then press Space and ask again.',
  ),
  CART_FAILED: retry(
    'Couldn’t confirm it is in your cart',
    'It may not have been added. Say “What is in my cart?” to check.',
  ),
  BLOCKED_ACTION: retry('Stopped before checkout', 'Saarathi never buys or checks out. Nothing was ordered.'),
  BAD_REQUEST: retry('Saarathi got confused', 'Press Space and say it another way.'),
  INTERNAL: retry('Something went wrong in the extension', 'Press Space and ask again.'),
  EXTENSION_UNAVAILABLE: EXTENSION_GONE,
};

const LANG_NAME: Record<Lang, string> = { te: 'Telugu', hi: 'Hindi', en: 'English' };
const STEP: Record<string, string> = {
  llm_understand: 'Understand',
  llm_respond: 'Write the answer',
  llm_clean_product: 'Tidy the product details',
  llm_reviews: 'Sum up the reviews',
  llm_compare: 'Compare',
  llm_similar: 'Pick similar ones',
  llm_image: 'Describe the picture',
  llm_ocr_clean: 'Tidy the text in the picture',
  extension: 'Amazon',
};
/** Backend and extension stage names, as people say them. */
export function stepLabel({ stage }: LogEntry): string {
  const [kind, a, b] = stage.split('_');
  const lang = (l?: string) => LANG_NAME[l as Lang] ?? l;
  if (kind === 'asr') return `Speech to text, ${lang(a)}`;
  if (kind === 'tts') return `Text to speech, ${lang(a)}`;
  if (kind === 'mt') return `${lang(a)} to ${lang(b)}`;
  return STEP[stage] ?? stage.replaceAll('_', ' ');
}

const quantity = (q: unknown) => Math.min(5, Math.max(1, Math.round(Number(q)) || 1));

export function connectVoice(deps: VoiceDeps): Voice {
  const { agent, ptt, earcons, extension, dispatch, onSettings } = deps;
  let started = false;
  let greeting = false;
  let greeted = false;
  let typed = false;
  let choosing = false;
  let applying = false;
  let chosen: Settings['language'] = 'auto';
  let reply: Line[] = [];
  let turns = 0;
  let current: PipelineTurn | undefined;
  let prev = agent.state;
  let ext: AppState['extension'] = 'checking';
  let warned: AppState['extension'] | undefined;
  /** What the extension returned this turn, and how it failed. */
  let found: TaskResultPayload[] = [];
  let failed: ClientErrorCode | undefined;
  /** The last search's items and the last product read: what "the second one" or "it" refers to. */
  let items: Item[] = [];
  let product: ProductDetails | undefined;
  /** The extension's stages this turn, for the behind-the-scenes timeline. */
  let stages: string[] = [];
  /** Hands-free is wanted (settings); `vad` listens while it is on. */
  let handsfree = false;
  let vad: Listener | undefined;
  /** Voice detection heard the user start: the page shows "Listening". Esc while it does drops the utterance. */
  let hearing = false;
  let dropping = false;

  /** The item the backend's add-to-cart question is about, found the way the backend finds it. */
  function held(slots: Record<string, unknown>): Item | ProductDetails | undefined {
    const asin = typeof slots.asin === 'string' ? slots.asin.trim().toUpperCase() : undefined;
    if (asin) return [...items, product].find((p) => p?.asin === asin);
    if (typeof slots.item_ref === 'number') return items.find((i) => i.rank === slots.item_ref);
    return product ?? (items.length === 1 ? items[0] : undefined);
  }
  const confirmOf = (p: Item | ProductDetails, q: unknown): Confirm => ({
    title: p.spokenTitle,
    ...(p.price && { price: p.price.display }),
    quantity: quantity(q),
  });

  /** The choice is made, by voice, by click, or by simply asking for something: shopping starts. */
  function endChoosing() {
    if (!choosing) return;
    choosing = false;
    agent.expect = undefined;
    agent.greetingKey = 'greeting';
    dispatch({ type: 'CHOOSING', on: false });
    dispatch({ type: 'SUGGEST', phrases: FIRST });
  }

  /** Typed input, a "You can say" phrase, Yes / No, or the clicked mode choice: a turn with `text`. */
  function sayText(text: string) {
    if (!text.trim()) return;
    typed = true;
    dispatch({ type: 'TEXT', text: text.trim() });
    void agent.sendText(text);
  }

  function setExtension(s: AppState['extension']) {
    ext = s;
    dispatch({ type: 'EXTENSION', status: s });
    warn();
  }
  /** Says and shows an extension problem once, after the greeting (INTEGRATION.md §6). */
  function warn() {
    if (!greeted || warned === ext || (ext !== 'missing' && ext !== 'reload')) return;
    warned = ext;
    dispatch({ type: 'FAIL', problem: ext === 'missing' ? EXTENSION_MISSING : EXTENSION_UPDATED });
    void agent.say(ext === 'missing' ? SAY_MISSING : SAY_UPDATED);
  }

  const log = () =>
    current &&
    dispatch({ type: 'LOG', turn: { ...current, steps: [...current.steps], pairs: [...current.pairs] } });

  function finishReply() {
    const lang = reply[0]?.lang ?? 'en';
    const en = reply.map((l) => l.textEn).filter(Boolean);
    const text = reply.map((l) => l.text).join(' ');
    dispatch({
      type: 'REPLY_DONE',
      ...(reply.length && {
        turn: { who: 'saarathi', text, lang, ...(en.length && { textEn: [...new Set(en)].join(' ') }) },
      }),
    });
    reply = [];
    // An extension problem stays on screen once Saarathi has said it.
    const problem = failed && TASK_PROBLEMS[failed];
    failed = undefined;
    if (problem) dispatch({ type: 'FAIL', problem });
  }

  const off = [
    agent.on('greeting', (on) => {
      greeting = on;
      if (on) return;
      dispatch({ type: 'GREETING_DONE' });
      greeted = true;
      warn();
    }),
    agent.on('caption', (c) => {
      if (c.who === 'user') return; // the page shows the user's words from TEXT and `understood`
      const line: Line = {
        text: c.text,
        lang: c.lang ?? 'en',
        ...(c.textEn && c.textEn !== c.text && { textEn: c.textEn }),
      };
      if (greeting) return dispatch({ type: 'GREET', line });
      reply.push(line);
      if (current && line.textEn) {
        const last = current.pairs.at(-1);
        if (last?.en === line.textEn)
          last.text += ` ${line.text}`; // one English batch can make several chunks
        else current.pairs.push({ en: line.textEn, text: line.text, lang: line.lang });
        log();
      }
      dispatch({ type: 'SPEAK', line, index: c.index ?? 1, total: c.total ?? 1 });
    }),
    agent.on('understood', (u) => {
      const text = u.transcripts.typed ?? u.understanding?.chosen_transcript ?? u.transcripts[u.lang] ?? '';
      const heard: Line = {
        text,
        lang: scriptLang(text) ?? u.lang, // the session can still be "en" while the words are Telugu
        ...(u.understanding?.normalized_query_en && { textEn: u.understanding.normalized_query_en }),
      };
      if (!typed && text) dispatch({ type: 'HEARD', line: heard });
      dispatch({ type: 'LANG', lang: u.lang, locked: u.lang_locked });
      typed = false;
      found = [];
      failed = undefined;
      stages = [];
      // Saying "Hindi" switches language; if one was chosen in settings, the setting follows the voice.
      if (chosen !== 'auto' && u.lang_locked && u.lang !== chosen) onSettings({ language: u.lang });
      const intent = u.understanding?.intent;
      if (intent) dispatch({ type: 'INTENT', intent });
      if (choosing && intent === 'choose_modes') {
        deps.onModes?.((u.understanding!.slots.modes as ShoppingMode[] | undefined) ?? []);
        endChoosing();
      } else if (choosing && intent && !STILL_CHOOSING.includes(intent)) endChoosing();
      if (intent && SUGGESTIONS[intent]) dispatch({ type: 'SUGGEST', phrases: SUGGESTIONS[intent] });
      current = { n: ++turns, heard, steps: [], pairs: [] };
      // The backend holds a cart add behind its gate and asks: show the item with Yes / No while it asks.
      const item =
        intent === 'add_to_cart' &&
        !u.commands.length &&
        u.reply?.chunks.length &&
        held(u.understanding!.slots);
      if (item) dispatch({ type: 'ASK_CONFIRM', confirm: confirmOf(item, u.understanding!.slots.quantity) });
    }),
    agent.on('log', ({ entries }) => {
      if (!current) return;
      current.steps.push(
        ...entries.map((e): Step => {
          // The extension's step lists the stages it went through: "search_product: searching, ranking". Bhashini
          // steps name their model by a bare id, which says nothing to a judge.
          const detail =
            e.stage === 'extension' && stages.length
              ? `${e.detail}: ${stages.join(', ')}`
              : e.detail && /^[0-9a-f]{24}$/.test(e.detail)
                ? `Bhashini (model ${e.detail.slice(0, 6)}…)`
                : e.detail;
          return { label: stepLabel(e), ms: e.ms, ...(detail && { detail }) };
        }),
      );
      log();
    }),
    agent.on('state', (s) => {
      if (!greeting && s === 'listening' && prev !== 'off' && prev !== 'listening') finishReply();
      prev = s;
      // While Saarathi is busy (and maybe talking), it takes clearer speech to interrupt it.
      vad?.setStrict(s !== 'listening');
    }),
    agent.on('progress', (p) => {
      dispatch({ type: 'PROGRESS', command: p.command, stage: p.stage, message: p.text, lang: p.lang });
      const stage = p.stage.replaceAll('_', ' ');
      if (!stages.includes(stage)) stages.push(stage);
    }),
    agent.on('question', (q) => {
      if (!q) return dispatch({ type: 'HANDOFF_CLEARED' });
      if (q.kind === 'confirm_action') {
        // Amazon's own cart question (not the one the user just said yes to): the user answers it.
        const d = q.details ?? {};
        const item = held({ asin: d.asin });
        const price = (d.price as Price | null | undefined)?.display;
        const confirm = item
          ? confirmOf(item, d.quantity)
          : {
              title: String(d.title ?? 'This product'),
              ...(price && { price }),
              quantity: quantity(d.quantity),
            };
        return dispatch({ type: 'ASK_CONFIRM', confirm });
      }
      if (q.kind !== 'choose') dispatch({ type: 'HANDOFF', handoff: { kind: q.kind, prompt: q.prompt } });
    }),
    agent.on('extension', (x) => {
      if ('error' in x) return void (failed = x.error.code as ClientErrorCode);
      found = x.results;
      for (const r of x.results) {
        if (r.intent === 'search_product') items = r.data.items;
        if (r.intent === 'get_product_details') product = r.data;
      }
    }),
    agent.on('display', (d) => {
      const search = found.find((r) => r.intent === 'search_product');
      if (search?.intent === 'search_product' && search.data.items.length) {
        // The extension's items, as many and in the order the backend chose to show (fewer in older-adult mode).
        const all = search.data.items;
        const shown = d.links.flatMap((l) => all.find((i) => l.href.includes(i.asin)) ?? []);
        dispatch({
          type: 'RESULTS',
          results: {
            kind: 'list',
            heading: d.heading || `Results for ${search.data.query}`,
            items: shown.length ? shown : all,
          },
        });
      } else if (d.table?.columns.length)
        dispatch({
          type: 'RESULTS',
          results: { kind: 'table', heading: d.heading || d.table.caption, table: d.table },
        });
      else if (d.bullets.length || d.links.length)
        dispatch({
          type: 'RESULTS',
          results: { kind: 'bullets', heading: d.heading || 'Results', bullets: d.bullets, links: d.links },
        });
    }),
    agent.on('rate', (r) => {
      if (!applying) onSettings({ speed: r }); // "slower" / "faster", said out loud
    }),
    agent.on('error', (e) => {
      // No server: the choice can't be confirmed, so shopping starts with what is ticked (already applied).
      endChoosing();
      dispatch(
        e.kind === 'offline'
          ? { type: 'OFFLINE', problem: OFFLINE }
          : {
              type: 'FAIL',
              problem: {
                title: 'Something went wrong',
                detail: `${e.message} Press Space to try again.`,
                action: 'retry',
              },
            },
      );
    }),
    agent.on('lang', ({ lang, locked }) => dispatch({ type: 'LANG', lang, locked })),
  ];

  const micFailed = () => dispatch({ type: 'FAIL', problem: MIC });
  const goneOffline = () => dispatch({ type: 'OFFLINE', problem: OFFLINE });
  const backOnline = () => dispatch({ type: 'ONLINE' });
  const win = typeof window === 'undefined' ? undefined : window;

  /** Hands-free: voice detection does what Space does in push to talk. */
  const heard: ListenerEvents = {
    onSpeechStart() {
      // Talking wins, as with Space: Saarathi goes quiet (a question from Amazon stays open for this answer).
      agent.hush();
      hearing = true;
      dispatch({ type: 'TALK_DOWN' });
    },
    onSpeech(wav) {
      hearing = false;
      if (dropping) return void (dropping = false); // Esc while the user was still talking
      // Speech can end without a start when Saarathi stops talking mid-utterance (the detector relaxes).
      dispatch({ type: 'TALK_DOWN' });
      dispatch({ type: 'TALK_UP' });
      void agent.sendAudio(wav);
    },
    onMisfire() {
      if (hearing) dispatch({ type: 'STOP' });
      hearing = dropping = false;
    },
  };

  /**
   * Opens the microphone the talk mode needs: voice detection (hands-free), or push to talk. Chrome asks for the
   * microphone the first time, while the greeting plays.
   */
  async function listen() {
    if (!handsfree) {
      await vad?.pause();
      dispatch({ type: 'HANDSFREE', on: false });
      return ptt.open().catch(micFailed);
    }
    void ptt.close();
    vad ??= deps.vad(heard);
    try {
      await vad.start();
    } catch {
      return micFailed(); // Space still works: it falls back to push to talk
    }
    if (!handsfree) return vad.pause(); // switched back meanwhile
    vad.setStrict(agent.state !== 'listening');
    dispatch({ type: 'HANDSFREE', on: true });
    earcons.play('mic open');
  }

  return {
    async start() {
      started = true;
      dispatch({ type: 'START' });
      if (deps.chooseModes) {
        // Every session starts with the shopping-mode choice, read out instead of the greeting.
        choosing = true;
        agent.greetingKey = 'choose_modes';
        agent.expect = 'modes';
        dispatch({ type: 'CHOOSING', on: true });
      }
      dispatch({ type: 'SUGGEST', phrases: choosing ? CHOOSE : FIRST });
      win?.addEventListener('offline', goneOffline);
      win?.addEventListener('online', backOnline);
      void extension.isInstalled().then((ok) => setExtension(ok ? 'connected' : 'missing'));
      off.push(extension.onStatus((s) => setExtension(s.connected ? 'connected' : 'reload')));
      void listen();
      await agent.start();
    },
    talkDown() {
      // Hands-free hears the user anyway: Space only silences Saarathi.
      if (vad?.listening) return agent.hush();
      // Talking wins: the greeting, a reply or a running task stops (unless Amazon waits for this answer).
      agent.hush();
      dispatch({ type: 'TALK_DOWN' });
      earcons.play('mic open');
      if (ptt.ready) ptt.begin();
      else ptt.open().then(() => ptt.begin(), micFailed);
    },
    talkUp() {
      if (vad?.listening) return;
      const wav = ptt.end();
      dispatch({ type: 'TALK_UP' });
      if (wav) return void agent.sendAudio(wav);
      earcons.play('mic closed'); // a tap, not speech: nothing is going on any more
      agent.stop();
      dispatch({ type: 'STOP' });
    },
    stop() {
      agent.stop();
      ptt.cancel();
      dropping = hearing;
      hearing = false;
      dispatch({ type: 'STOP' });
    },
    say: sayText,
    finishChoosing(modes) {
      if (!choosing) return;
      // Sent like a spoken answer ("1 and 3", or "done"), so the backend confirms it in the user's language, in
      // words written for that language; the reply's `choose_modes` closes the choice (see `understood`).
      const numbers = MODE_OPTIONS.filter((o) => modes.includes(o.mode)).map((o) => o.n);
      sayText(numbers.length ? numbers.join(' and ') : 'done');
    },
    repeat: () => void agent.repeat(),
    tell: (textEn) => void agent.say(textEn),
    apply(s) {
      chosen = s.language;
      applying = true;
      agent.rate = speechRate(s);
      applying = false;
      agent.mode = { simpler: s.simpler, ageing: s.ageing };
      agent.voice = s.voice;
      agent.language = s.language === 'auto' ? undefined : s.language;
      agent.quiet = s.srReadsReplies;
      earcons.volume = s.earconVolume;
      if (handsfree === (s.talkMode === 'handsfree')) return;
      handsfree = !handsfree;
      if (started) void listen();
    },
    async destroy() {
      off.forEach((f) => f());
      win?.removeEventListener('offline', goneOffline);
      win?.removeEventListener('online', backOnline);
      await agent.destroy();
      await ptt.close();
      await vad?.destroy();
    },
  };
}
