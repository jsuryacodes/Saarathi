/**
 * The voice turn loop (backend/BACKEND.md §2 and §5), framework-free so any website can use it:
 *
 *   speech ─► /api/understand ─► play_first / reply ─► done
 *                              └► commands ─► extension ─► /api/respond ─► spoken reply
 *
 * Rules it keeps:
 *  - A new utterance always wins: it aborts the turn in flight (fetches, extension task, audio).
 *  - Talking over Saarathi stops it at once (barge-in).
 *  - The extension's add-to-cart question is answered "yes" only for the exact ASIN the backend released after the
 *    user's spoken yes. Any other question from Amazon goes to the user, and only their clear yes adds an item.
 *  - Every failure ends in something spoken, never silence. While Amazon works, its progress is spoken in the
 *    user's language (pre-recorded lines), newest first.
 */
import type {
  IntentInput,
  NeedsUserPayload,
  ProgressPayload,
  SaarathiClient,
  SaarathiTask,
  Stage,
  TaskResultPayload,
} from '@saarathi/extension-client';
import {
  BackendError,
  type BackendApi,
  type Chunk,
  type Command,
  type Display,
  type FixedPromptKey,
  type FixedPrompts,
  type Lang,
  type LogEntry,
  type Mode,
  type Reply,
  type RespondRequest,
  type UnderstandResponse,
} from './api';
import type { Earcons } from './earcons';
import type { Listener, ListenerEvents } from './listener';
import { micProblem, type Recorder } from './recorder';
import type { Player } from './player';

export type AgentState = 'off' | 'listening' | 'thinking' | 'working' | 'speaking';

export interface Caption {
  who: 'user' | 'saarathi';
  text: string;
  /** English source of a Saarathi line (shown on hover or to sighted helpers); absent for the user. */
  textEn?: string;
  /** Language of `text`, for `lang` attributes and the right font. */
  lang?: Lang;
  /** Which chunk of the reply this is (1-based) and how many there are. */
  index?: number;
  total?: number;
}

export interface AgentEvents {
  state: AgentState;
  caption: Caption;
  display: Display;
  /** Short progress or problem line for a status region ("Searching Amazon for …"). */
  status: string;
  /** Pipeline timings of one backend call: the stages and milliseconds (ASR, LLM, MT, TTS, extension). */
  log: { turn: number; entries: LogEntry[] };
  lang: { lang: Lang; locked: boolean };
  rate: number;
  listening: boolean;
  /** The whole /api/understand answer, before it is acted on (transcripts, intent, slots, language). */
  understood: UnderstandResponse;
  /** The greeting started (true) or ended or was skipped (false). */
  greeting: boolean;
  /** A turn failed: `offline` = the backend can't be reached; `backend` = it answered with an error. */
  error: { kind: 'offline' | 'backend'; message: string };
  /** The extension's progress, with the line spoken for it (`text` in `lang`) and the command it belongs to. */
  progress: ProgressPayload & { command: string; text: string; lang: Lang };
  /**
   * Amazon is waiting on the user: a sign-in, a security check, a one-time code, or a cart question for an item the
   * user didn't just say yes to (answer it with a spoken or typed yes / no). null once it is over.
   */
  question: NeedsUserPayload | null;
  /** What the extension's commands came back with this turn (a list: compare runs several), or how they failed. */
  extension: { results: TaskResultPayload[] } | { error: { code: string; reason: string } };
  /** Push-to-talk recording started (true) or stopped (false). */
  recording: boolean;
  /** The session ended (the user said goodbye). start() begins a new one. */
  ended: null;
}

export interface VoiceAgentOptions {
  api: BackendApi;
  extension: SaarathiClient;
  player: Player;
  earcons?: Earcons;
  /** Builds the microphone listener. Leave out for typed-only use (and in tests). */
  listener?: (events: ListenerEvents) => Listener;
  /** Push-to-talk recorder: how the user talks unless hands-free listening is on. */
  recorder?: () => Recorder;
  /**
   * Hands-free listening (voice detection reacts to any nearby speech). Default false: the microphone records only
   * while the user holds the talk key (Space) or presses it to start and again to send.
   */
  handsFree?: boolean;
  mode?: Mode;
  /** Play the te → hi → en greeting loop after start(). Default true. */
  greeting?: boolean;
  /** Silence after each greeting, in ms. Default 5000 hands-free (BACKEND.md §5), 0 push to talk. */
  greetingGapMs?: number;
  /** Rounds of te → hi → en. Default 2 hands-free, 1 push to talk. */
  greetingCycles?: number;
  /** Play "I am still here" after the greeting. Default true hands-free, false push to talk. */
  dormant?: boolean;
  /**
   * How long to wait for a chunk's audio before speaking it with the browser's voice instead (only when the browser
   * has a voice for that language). Default 6000.
   */
  audioWaitMs?: number;
}

export interface VoiceAgent {
  /** Call from a click: unlocks audio, opens the microphone, creates the session, greets. */
  start(): Promise<void>;
  /** Esc: stop talking, cancel the running task and the turn. Keeps listening. */
  stop(): void;
  /**
   * The user is about to talk (push to talk pressed, or speech heard hands-free): silence at once. Like stop(), except that a task waiting on
   * the user's answer keeps waiting: what they say next answers it.
   */
  hush(): void;
  /** Speaks an English line in the session language, when nothing else is going on (connection guidance). */
  say(textEn: string): Promise<void>;
  setListening(on: boolean): Promise<void>;
  /** Typed request (hearing mode, or no microphone). */
  sendText(text: string): Promise<void>;
  /** One recorded utterance (WAV). The listener calls this; exposed for tests and push-to-talk. */
  sendAudio(wav: Blob): Promise<void>;
  /** Replays the last answer from its cached audio: instant, no backend call. */
  repeat(): Promise<void>;
  /**
   * Push-to-talk, as a toggle (easier than holding a key for keyboard and screen-reader users): the first call
   * starts recording and interrupts Saarathi, the second sends what was said.
   */
  pushToTalk(): Promise<void>;
  /** Hold-to-talk: start recording (interrupts Saarathi). */
  startTalking(): Promise<void>;
  /** Hold-to-talk: stop recording and send what was said. */
  stopTalking(): Promise<void>;
  readonly recording: boolean;
  /** Turn hands-free listening on or off. */
  setHandsFree(on: boolean): Promise<void>;
  mode: Mode;
  rate: number;
  /** TTS voice. */
  voice: 'female' | 'male';
  /**
   * Saarathi says nothing and the backend makes no audio: the page's screen reader reads the captions instead.
   * Earcons still play.
   */
  quiet: boolean;
  /** Which prompt the greeting loop plays: 'greeting' (default) or 'choose_modes' (the shopping-mode choice). */
  greetingKey: FixedPromptKey;
  /** Sent as `expect` to /api/understand: 'modes' while the user is choosing shopping modes. */
  expect: 'modes' | undefined;
  /** The language the user chose (sent as `lang` to /api/understand); undefined = automatic. */
  language: Lang | undefined;
  readonly state: AgentState;
  readonly lang: Lang;
  on<E extends keyof AgentEvents>(event: E, cb: (e: AgentEvents[E]) => void): () => void;
  destroy(): Promise<void>;
}

const GREETING_LANGS: Lang[] = ['te', 'hi', 'en'];
const GREETING_CYCLES = 2;
/** The thinking tick starts once a turn has waited this long, then repeats (DESIGN.md "Sound"). */
const THINK_AFTER_MS = 1500;
const TICK_MS = 1200;
const OFFLINE_LINE: Record<Lang, string> = {
  en: 'I cannot reach the Saarathi server right now. Please check that it is running, then try again.',
  hi: 'अभी सारथी सर्वर से संपर्क नहीं हो पा रहा है। कृपया थोड़ी देर बाद फिर कोशिश कीजिए।',
  te: 'ప్రస్తుతం సారథి సర్వర్‌ను చేరుకోలేకపోతున్నాను. దయచేసి కాసేపు ఆగి మళ్ళీ ప్రయత్నించండి.',
};

/** Codes that are an answer, not a problem: no error earcon. */
const CALM_CODES = ['CANCELLED', 'USER_DECLINED'];

const PROGRESS_PROMPT: Partial<Record<Stage, FixedPromptKey>> = {
  opening_site: 'progress_opening_site',
  searching: 'progress_searching',
  reading_results: 'progress_reading_results',
  reading_more_pages: 'progress_reading_more',
  ranking: 'progress_ranking',
  opening_product: 'progress_opening_product',
  reading_details: 'progress_reading_details',
  adding_to_cart: 'progress_adding',
  verifying: 'progress_verifying',
};

/** The pre-recorded line for one of the extension's progress messages (its own are English only). */
export function progressPrompt(command: string, p: Pick<ProgressPayload, 'stage' | 'message'>) {
  // The extension's heartbeat during slow stages, and its first line after a sign-in or security check.
  if (p.message === 'Still working on it.') return 'progress_still_working';
  if (p.message.startsWith('Thanks.')) return 'progress_resumed';
  if (command === 'get_cart' && p.stage === 'opening_site') return 'progress_opening_cart';
  if (command === 'get_cart' && p.stage === 'reading_results') return 'progress_reading_cart';
  return PROGRESS_PROMPT[p.stage];
}

const sleep = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve) => {
    const t = setTimeout(done, ms);
    function done() {
      clearTimeout(t);
      signal.removeEventListener('abort', done);
      resolve();
    }
    signal.addEventListener('abort', done, { once: true });
  });

const isAbort = (e: unknown) => (e as Error)?.name === 'AbortError';

type TurnInput = { audio?: Blob; text?: string };

export function createVoiceAgent(opts: VoiceAgentOptions): VoiceAgent {
  const { api, extension, player, earcons } = opts;
  const audioWaitMs = opts.audioWaitMs ?? 6000;
  const listeners = new Map<keyof AgentEvents, Set<(e: never) => void>>();
  const emit = <E extends keyof AgentEvents>(event: E, e: AgentEvents[E]) =>
    listeners.get(event)?.forEach((cb) => (cb as (e: AgentEvents[E]) => void)(e));

  let state: AgentState = 'off';
  let sessionId: string | undefined;
  let lang: Lang = 'en';
  let locked = false;
  let mode: Mode = opts.mode ?? { simpler: false, ageing: false };
  let prompts: FixedPrompts | undefined;
  let turnSeq = 0;
  let turn: AbortController | undefined;
  let greeting: AbortController | undefined;
  let task: SaarathiTask | undefined;
  let mic: Listener | undefined;
  let lastReply: Reply | undefined;
  let voice: 'female' | 'male' = 'female';
  let language: Lang | undefined;
  let greetingKey: FixedPromptKey = 'greeting';
  let expect: 'modes' | undefined;
  /** Chunks spoken so far: a turn that spoke something ends with the `done` earcon. */
  let spoken = 0;
  /** A question from Amazon that waits for the user (see the `question` event). */
  let asking: { task: SaarathiTask; q: NeedsUserPayload } | undefined;
  let quiet = false;
  /** Saarathi's voice: silent while `quiet`. */
  const out = {
    playUrl: (url: string, signal?: AbortSignal) => (quiet ? Promise.resolve() : player.playUrl(url, signal)),
    speak: (text: string, l: Lang, signal?: AbortSignal) =>
      quiet ? Promise.resolve() : player.speak(text, l, signal),
  };
  const ttsMode = () => (quiet ? ('none' as const) : ('first' as const));
  let rec: Recorder | undefined;
  let micWasOn = false;
  let handsFree = opts.handsFree ?? false;

  function setState(s: AgentState) {
    if (s === state) return;
    state = s;
    mic?.setStrict(s === 'speaking');
    emit('state', s);
  }

  /** Lines spoken while Amazon works (progress, its questions) are part of the work: the state stays `working`. */
  function speaking() {
    if (state !== 'working') setState('speaking');
  }

  function endQuestion(t?: SaarathiTask) {
    if (!asking || (t && asking.task !== t)) return;
    asking = undefined;
    emit('question', null);
  }

  function setLang(l: Lang, isLocked: boolean) {
    if (l === lang && isLocked === locked) return;
    lang = l;
    locked = isLocked;
    emit('lang', { lang, locked });
  }

  async function ensureSession(fresh = false): Promise<string> {
    if (sessionId && !fresh) return sessionId;
    const s = await api.createSession();
    sessionId = s.session_id;
    setLang(s.lang, s.lang_locked);
    return sessionId;
  }

  // ─── Audio out ────────────────────────────────────────────────────────────

  /** Plays a pre-recorded prompt; falls back to browser speech of its text. */
  async function playPrompt(key: FixedPromptKey, l: Lang, signal: AbortSignal) {
    const text = prompts?.[key]?.[l];
    if (text) emit('caption', { who: 'saarathi', text, lang: l });
    speaking();
    try {
      await out.playUrl(api.promptAudioUrl(key, l), signal);
    } catch {
      if (!signal.aborted && text) await out.speak(text, l, signal);
    }
  }

  /** Audio URL for one chunk: ready, fetched now (tts "first"), or null for browser speech. */
  function audioFor(c: Chunk, signal: AbortSignal): Promise<string | null> {
    if (!c.audio_pending || quiet) return Promise.resolve(c.audio_url);
    return api.tts({ lang: c.tts_lang, text: c.text, gender: voice }, signal).then(
      (r) => r.audio_url ?? null,
      () => null,
    );
  }

  /** The chunk's audio URL, or 'late' if a browser voice can stand in and the audio isn't ready in time. */
  async function waitAudio(
    p: Promise<string | null>,
    l: Lang,
    signal: AbortSignal,
  ): Promise<string | null | 'late'> {
    if (!player.canSpeak(l)) return p;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<'late'>((resolve) => (timer = setTimeout(() => resolve('late'), audioWaitMs)));
    const onAbort = () => clearTimeout(timer);
    signal.addEventListener('abort', onAbort, { once: true });
    try {
      return await Promise.race([p, late]);
    } finally {
      clearTimeout(timer);
      signal.removeEventListener('abort', onAbort);
    }
  }

  async function playReply(r: Reply, n: number, signal: AbortSignal) {
    const resolved: (string | null)[] = [];
    try {
      await playChunks(r, n, signal, resolved);
    } finally {
      // Keep it for repeat(), with the audio we already fetched, so a replay needs no TTS call.
      lastReply = {
        ...r,
        log: [],
        chunks: r.chunks.map((c, i) =>
          resolved[i] === undefined ? c : { ...c, audio_url: resolved[i]!, audio_pending: false },
        ),
      };
    }
  }

  async function playChunks(r: Reply, n: number, signal: AbortSignal, resolved: (string | null)[]) {
    if (r.log.length) emit('log', { turn: n, entries: r.log });
    const d = r.display;
    if (d.heading || d.bullets.length || d.table || d.links.length) emit('display', d);
    if (!r.chunks.length) return;
    speaking();
    // The sandbox makes speech one request at a time and slower than it plays, so keep it busy: ask for the next
    // two chunks while this one plays.
    const audio: Promise<string | null>[] = [];
    const want = (i: number) => {
      if (i < r.chunks.length) audio[i] ??= audioFor(r.chunks[i]!, signal);
    };
    for (let i = 0; i < r.chunks.length && !signal.aborted; i++) {
      const c = r.chunks[i]!;
      want(i);
      want(i + 1);
      want(i + 2);
      // The sandbox sometimes takes 20 s or more for one sentence (live: English 24.7 s, queued behind an
      // interrupted reply). Rather than leave a blind user in silence, speak it with the browser's own voice.
      const ready = await waitAudio(audio[i]!, c.tts_lang, signal);
      if (signal.aborted) break;
      const url = ready === 'late' ? null : ready;
      if (ready !== 'late') resolved[i] = url;
      spoken++;
      emit('caption', {
        who: 'saarathi',
        text: c.text,
        textEn: c.text_en,
        lang: c.tts_lang,
        index: i + 1,
        total: r.chunks.length,
      });
      try {
        if (url) await out.playUrl(url, signal);
        else await out.speak(c.text, c.tts_lang, signal);
      } catch {
        if (!signal.aborted) await out.speak(c.text, c.tts_lang, signal);
      }
    }
  }

  /** Speaks an English line in the session language through the backend, or the browser if that fails. */
  async function sayEnglish(textEn: string, n: number, signal: AbortSignal) {
    try {
      await playReply(
        await api.speak({ lang, text_en: textEn, gender: voice, tts: ttsMode() }, signal),
        n,
        signal,
      );
    } catch (e) {
      if (signal.aborted || isAbort(e)) return;
      emit('caption', { who: 'saarathi', text: textEn, lang: 'en' });
      await out.speak(textEn, 'en', signal);
    }
  }

  /** A problem the user must hear about (they may not see the screen): shown, and spoken in English. */
  async function sayProblem(text: string) {
    emit('status', text);
    earcons?.play('error');
    if (!quiet) await player.speak(text, 'en');
  }

  // ─── Extension ────────────────────────────────────────────────────────────

  /** Speaks one progress line in the session language. A newer one cuts it off (the player plays one thing). */
  async function narrate(command: string, p: ProgressPayload, signal: AbortSignal) {
    const key = progressPrompt(command, p);
    const text = key && prompts?.[key]?.[lang];
    try {
      if (!key || !text) throw new Error('no pre-recorded line');
      await out.playUrl(api.promptAudioUrl(key, lang), signal);
    } catch {
      if (!signal.aborted) await out.speak(text || p.message, text ? lang : 'en', signal);
    }
  }

  function runCommand(
    cmd: Command,
    releasedAsin: string | undefined,
    n: number,
    signal: AbortSignal,
    onProgress: (p: ProgressPayload) => void,
  ) {
    const t = extension.startTask({ name: cmd.name, ...cmd.params } as IntentInput);
    task = t;
    const onAbort = () => t.cancel();
    signal.addEventListener('abort', onAbort, { once: true });
    t.on('progress', (p) => {
      endQuestion(t); // it carries on, so whatever it asked is settled
      emit('status', p.message);
      onProgress(p);
    });
    t.on('needs_user', (q) => {
      const asin = typeof q.details?.asin === 'string' ? q.details.asin.toUpperCase() : undefined;
      if (q.kind === 'confirm_action' && releasedAsin && asin === releasedAsin.toUpperCase()) {
        // The item the user just said yes to: the backend released exactly this ASIN.
        t.respond(q.requestId, { confirmed: true });
        return;
      }
      // Sign-in, CAPTCHA or OTP (the extension has focused the Amazon tab and resumes by itself once it's done), or
      // a cart question the backend's gate didn't cover: the user answers that one (answerQuestion).
      asking = { task: t, q };
      emit('question', q);
      emit('status', q.prompt);
      earcons?.play('confirm');
      if (q.kind === 'login_required') void playPrompt('signin_needed', lang, signal);
      else void sayEnglish(q.prompt, n, signal);
    });
    return t.done.finally(() => {
      signal.removeEventListener('abort', onAbort);
      endQuestion(t);
      if (task === t) task = undefined;
    });
  }

  /** The user's answer to Amazon's cart question: only a clear yes adds the item. */
  async function answerQuestion(a: { task: SaarathiTask; q: NeedsUserPayload }, input: TurnInput) {
    endQuestion(); // closed now: the thinking tick runs while the answer is worked out
    player.stop();
    if (input.audio) earcons?.play('mic closed');
    if (input.text) emit('caption', { who: 'user', text: input.text, lang });
    let yes = false;
    try {
      const u = await understandWithRetry(input, turn?.signal ?? new AbortController().signal);
      emit('understood', u);
      yes = u.understanding?.intent === 'confirm';
    } catch {
      // Not understood is not a yes.
    }
    // ponytail: anything but a yes declines, a new request too (the user asks it again after "I did not add it").
    a.task.respond(a.q.requestId, { confirmed: yes });
  }

  // ─── One turn ─────────────────────────────────────────────────────────────

  async function understandWithRetry(input: TurnInput, signal: AbortSignal) {
    const req = {
      ...input,
      capabilities: extension.info?.capabilities,
      tts: ttsMode(),
      lang: language,
      expect,
    };
    try {
      return await api.understand({ sessionId: await ensureSession(), ...req }, signal);
    } catch (e) {
      // The backend keeps sessions in memory: after a restart ours is gone. Open a new one and try once more.
      if (e instanceof BackendError && e.status === 400 && /session/i.test(e.message))
        return api.understand({ sessionId: await ensureSession(true), ...req }, signal);
      throw e;
    }
  }

  async function runTurn(input: TurnInput) {
    cancelGreeting();
    if (asking?.q.kind === 'confirm_action') return answerQuestion(asking, input);
    turn?.abort();
    player.stop();
    const ctl = new AbortController();
    turn = ctl;
    const { signal } = ctl;
    const n = ++turnSeq;
    if (input.audio) earcons?.play('mic closed');
    setState('thinking');
    if (input.text) emit('caption', { who: 'user', text: input.text, lang });
    const stopTicks = thinkingTicks();
    const spokenBefore = spoken;

    try {
      const u = await understandWithRetry(input, signal);
      if (signal.aborted) return;
      await handleUnderstanding(u, n, signal);
      if (!signal.aborted && spoken > spokenBefore) earcons?.play('done');
    } catch (e) {
      if (signal.aborted || isAbort(e)) return;
      earcons?.play('error');
      const offline = e instanceof BackendError && e.status === 0;
      const message = offline
        ? 'Cannot reach the Saarathi server.'
        : `Something went wrong: ${(e as Error).message}`;
      emit('status', message);
      emit('caption', { who: 'saarathi', text: OFFLINE_LINE[lang], lang });
      emit('error', { kind: offline ? 'offline' : 'backend', message });
      await out.speak(OFFLINE_LINE[lang], lang, signal);
    } finally {
      stopTicks();
      if (turn === ctl) {
        turn = undefined;
        setState(state === 'off' ? 'off' : 'listening');
      }
    }
  }

  async function handleUnderstanding(u: UnderstandResponse, n: number, signal: AbortSignal) {
    emit('understood', u);
    if (u.log.length) emit('log', { turn: n, entries: u.log });
    const heard = u.understanding?.chosen_transcript || u.transcripts[u.lang] || '';
    if (heard && !u.transcripts.typed) emit('caption', { who: 'user', text: heard, lang: u.lang });
    setLang(u.lang, u.lang_locked);

    if (u.local_action === 'set_speed' && u.speed) {
      player.rate = u.speed;
      emit('rate', player.rate);
    }
    if (u.local_action === 'stop') task?.cancel();

    if (!u.commands.length) {
      // The backend holds a cart add behind its gate and asks first: mark the question with its earcon.
      if (u.understanding?.intent === 'add_to_cart' && u.reply?.chunks.length) earcons?.play('confirm');
      if (u.play_first) await playPrompt(u.play_first, u.lang, signal);
      if (u.reply && !signal.aborted) await playReply(u.reply, n, signal);
      if (u.local_action === 'end') await endSession();
      return;
    }

    const intent = u.understanding?.intent ?? 'clarify';
    const released =
      intent === 'confirm' && typeof u.commands[0]?.params.asin === 'string'
        ? u.commands[0].params.asin
        : undefined;
    const body: RespondRequest = { session_id: u.session_id, intent, mode, gender: voice, tts: ttsMode() };

    // Progress is spoken once the work is under way; until then (a "now speaking Hindi" prompt) the newest waits.
    let held: (() => void) | undefined;
    const progress = (command: string) => (p: ProgressPayload) => {
      const key = progressPrompt(command, p);
      const text = (key && prompts?.[key]?.[lang]) || p.message;
      emit('progress', { ...p, command, text, lang: text === p.message ? 'en' : lang });
      held = () => void narrate(command, p, signal);
      if (state === 'working') held();
    };

    // Start on Amazon straight away; a "now speaking Hindi" prompt plays meanwhile instead of holding it up.
    const started = performance.now();
    const work = (async () => {
      const results: TaskResultPayload[] = [];
      for (const cmd of u.commands)
        results.push(await runCommand(cmd, released, n, signal, progress(cmd.name)));
      return results;
    })();
    work.catch(() => {});
    if (u.play_first) await playPrompt(u.play_first, u.lang, signal);
    if (signal.aborted) return;
    setState('working');
    held?.();
    try {
      const results = await work;
      body.extension_result = intent === 'compare' ? results : results[0];
      emit('extension', { results });
    } catch (e) {
      if (signal.aborted) return;
      const err = e as { code?: string; message?: string };
      body.extension_error = { code: err.code ?? 'INTERNAL', reason: err.message ?? '' };
      emit('extension', { error: body.extension_error });
      if (!CALM_CODES.includes(body.extension_error.code)) earcons?.play('error');
    }
    if (signal.aborted) return;
    emit('log', {
      turn: n,
      entries: [
        {
          stage: 'extension',
          ms: Math.round(performance.now() - started),
          detail: u.commands.map((c) => c.name).join(', '),
        },
      ],
    });

    setState('thinking');
    const reply = await api.respond(body, signal);
    if (!signal.aborted) await playReply(reply, n, signal);
  }

  /** After a goodbye: stop listening and recording, forget the session. start() begins a new one. */
  async function endSession() {
    cancelGreeting();
    endQuestion();
    task?.cancel();
    if (rec?.recording) {
      await rec.stop();
      emit('recording', false);
    }
    if (mic?.listening) await mic.pause().catch(() => {});
    emit('listening', false);
    sessionId = undefined;
    lastReply = undefined;
    setState('off');
    emit('ended', null);
  }

  /** Hands-free listening: voice detection hears any nearby speech, so it is opt-in. */
  function startHandsFree() {
    if (!opts.listener) return;
    mic ??= opts.listener({
      onSpeechStart() {
        // Barge-in: the user talks over Saarathi.
        cancelGreeting();
        if (state === 'speaking') {
          turn?.abort();
          player.stop();
          setState('listening');
        }
      },
      onSpeech: (wav) => void runTurn({ audio: wav }),
      onError: (e) => console.error('[Saarathi] hands-free listening failed:', e),
    });
    // Don't hold the greeting back while Chrome's permission prompt is open: it tells the user what to do.
    emit('status', 'Allow the microphone when Chrome asks, then just talk.');
    mic.start().then(
      () => {
        emit('status', '');
        emit('listening', true);
        earcons?.play('mic open');
      },
      (e: unknown) => {
        emit('listening', false);
        void sayProblem(micProblem(e));
      },
    );
  }

  // ─── Greeting loop ────────────────────────────────────────────────────────

  function cancelGreeting() {
    greeting?.abort();
    greeting = undefined;
  }

  async function greet() {
    const ctl = new AbortController();
    greeting = ctl;
    const { signal } = ctl;
    emit('greeting', true);
    const known = language ?? (locked ? lang : undefined);
    const order = known ? [known] : GREETING_LANGS;
    // Hands-free: te → hi → en with listening gaps, twice, then "I am still here" (BACKEND.md §5). Push to talk: once,
    // straight on, each greeting followed by how to talk ("hold the space bar…"); pressing Space cuts it short.
    const gap = opts.greetingGapMs ?? (handsFree ? 5000 : 0);
    const cycles = known ? 1 : (opts.greetingCycles ?? (handsFree ? GREETING_CYCLES : 1));
    for (let cycle = 0; cycle < cycles && !signal.aborted; cycle++)
      for (const l of order) {
        if (signal.aborted) break;
        setState('speaking');
        await playPrompt(greetingKey, l, signal);
        if (!handsFree && !signal.aborted) await playPrompt('press_space', l, signal);
        if (signal.aborted) break;
        setState('listening');
        if (gap) await sleep(gap, signal);
      }
    if (!signal.aborted && (opts.dormant ?? handsFree)) {
      setState('speaking');
      await playPrompt('dormant', known ?? 'en', signal);
      if (!signal.aborted) setState('listening');
    }
    if (greeting === ctl) greeting = undefined;
    emit('greeting', false);
  }

  /** The soft tick while a turn waits (DESIGN.md "Sound"): from 1.5 s on, never over Saarathi's own voice. */
  function thinkingTicks() {
    let every: ReturnType<typeof setInterval> | undefined;
    const tick = () => {
      if ((state === 'thinking' || state === 'working') && !player.playing && !asking)
        earcons?.play('thinking');
    };
    const first = setTimeout(() => {
      tick();
      every = setInterval(tick, TICK_MS);
    }, THINK_AFTER_MS);
    return () => {
      clearTimeout(first);
      clearInterval(every);
    };
  }

  // ─── Public ───────────────────────────────────────────────────────────────

  const agent: VoiceAgent = {
    get state() {
      return state;
    },
    get lang() {
      return lang;
    },
    get mode() {
      return mode;
    },
    set mode(m: Mode) {
      mode = { ...m };
    },
    get rate() {
      return player.rate;
    },
    set rate(r: number) {
      player.rate = r;
      emit('rate', player.rate);
    },
    get voice() {
      return voice;
    },
    set voice(v) {
      voice = v;
    },
    get quiet() {
      return quiet;
    },
    set quiet(q) {
      quiet = q;
      if (q) player.stop();
    },
    get language() {
      return language;
    },
    set language(l) {
      language = l;
    },
    get greetingKey() {
      return greetingKey;
    },
    set greetingKey(k) {
      greetingKey = k;
    },
    get expect() {
      return expect;
    },
    set expect(e) {
      expect = e;
    },
    on(event, cb) {
      const set = listeners.get(event) ?? new Set();
      listeners.set(event, set.add(cb));
      return () => void set.delete(cb);
    },

    async start() {
      if (state !== 'off') return;
      setState('listening');
      const installed = await extension.isInstalled();
      if (!installed)
        emit('status', 'The Saarathi Chrome extension was not found. Searching Amazon will not work.');
      try {
        [prompts] = await Promise.all([api.prompts(), ensureSession()]);
      } catch (e) {
        emit('status', (e as Error).message);
        earcons?.play('error');
        emit('caption', { who: 'saarathi', text: OFFLINE_LINE.en, lang: 'en' });
        const offline = e instanceof BackendError && e.status === 0;
        emit('error', { kind: offline ? 'offline' : 'backend', message: (e as Error).message });
        await out.speak(OFFLINE_LINE.en, 'en');
      }
      if (handsFree) startHandsFree();
      if (opts.greeting !== false && sessionId) void greet();
    },

    get recording() {
      return rec?.recording ?? false;
    },

    async setHandsFree(on) {
      handsFree = on;
      if (on && state !== 'off') startHandsFree();
      else if (!on && mic?.listening) {
        await mic.pause().catch(() => {});
        emit('listening', false);
      }
    },

    async startTalking() {
      if (!opts.recorder || rec?.recording) return;
      rec ??= opts.recorder();
      // Interrupt Saarathi, and pause hands-free listening so the speech isn't sent twice.
      agent.hush();
      micWasOn = mic?.listening ?? false;
      if (micWasOn) await mic?.pause();
      try {
        await rec.start();
      } catch (e) {
        if (micWasOn) await mic?.start().catch(() => {});
        void sayProblem(micProblem(e));
        return;
      }
      earcons?.play('mic open');
      emit('recording', true);
      emit('status', 'Listening. Let go of Space, or press it again, to send.');
    },

    async stopTalking() {
      if (!rec?.recording) return;
      const wav = await rec.stop();
      emit('recording', false);
      emit('status', wav ? '' : 'That was too short. Hold Space while you speak.');
      if (micWasOn && handsFree) await mic?.start().catch(() => {});
      if (wav) await runTurn({ audio: wav });
    },

    stop() {
      cancelGreeting();
      turn?.abort();
      task?.cancel();
      player.stop();
      if (state !== 'off') setState('listening');
    },

    hush() {
      cancelGreeting();
      if (asking) player.stop();
      else agent.stop();
    },

    async say(textEn) {
      if (state !== 'listening' || turn || greeting) return; // busy: what is going on speaks for itself
      const ctl = new AbortController();
      turn = ctl;
      try {
        await sayEnglish(textEn, ++turnSeq, ctl.signal);
      } finally {
        if (turn === ctl) {
          turn = undefined;
          setState(agent.state === 'off' ? 'off' : 'listening'); // destroy() may have run meanwhile
        }
      }
    },

    async setListening(on) {
      if (!mic) return;
      try {
        if (on) await mic.start();
        else await mic.pause();
      } catch (e) {
        void sayProblem(micProblem(e));
      }
      emit('listening', mic.listening);
    },

    pushToTalk: () => (rec?.recording ? agent.stopTalking() : agent.startTalking()),

    sendText: (text) => (text.trim() ? runTurn({ text: text.trim() }) : Promise.resolve()),
    sendAudio: (wav) => runTurn({ audio: wav }),

    async repeat() {
      const r = lastReply;
      if (!r) return;
      cancelGreeting();
      turn?.abort();
      player.stop();
      const ctl = new AbortController();
      turn = ctl;
      try {
        await playChunks(r, ++turnSeq, ctl.signal, []);
      } finally {
        if (turn === ctl) {
          turn = undefined;
          setState(state === 'off' ? 'off' : 'listening');
        }
      }
    },

    async destroy() {
      agent.stop();
      setState('off');
      await mic?.destroy();
      mic = undefined;
    },
  };
  return agent;
}
