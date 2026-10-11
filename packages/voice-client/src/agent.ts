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
 *    user's spoken yes. Anything else is declined: the backend's confirmation gate is the only way into the cart.
 *  - Every failure ends in something spoken, never silence.
 */
import type {
  IntentInput,
  SaarathiClient,
  SaarathiTask,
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
  /** Silence after each greeting, in ms. Default 5000 (BACKEND.md §5). */
  greetingGapMs?: number;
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
  readonly state: AgentState;
  readonly lang: Lang;
  on<E extends keyof AgentEvents>(event: E, cb: (e: AgentEvents[E]) => void): () => void;
  destroy(): Promise<void>;
}

const GREETING_LANGS: Lang[] = ['te', 'hi', 'en'];
const GREETING_CYCLES = 2;
const TICK_MS = 2000;
const OFFLINE_LINE: Record<Lang, string> = {
  en: 'I cannot reach the Saarathi server right now. Please check that it is running, then try again.',
  hi: 'अभी सारथी सर्वर से संपर्क नहीं हो पा रहा है। कृपया थोड़ी देर बाद फिर कोशिश कीजिए।',
  te: 'ప్రస్తుతం సారథి సర్వర్‌ను చేరుకోలేకపోతున్నాను. దయచేసి కాసేపు ఆగి మళ్ళీ ప్రయత్నించండి.',
};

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
  let rec: Recorder | undefined;
  let micWasOn = false;
  let handsFree = opts.handsFree ?? false;

  let stopTicks: (() => void) | undefined;

  function setState(s: AgentState) {
    if (s === state) return;
    state = s;
    mic?.setStrict(s === 'speaking');
    // A soft tick while the user waits (backend or Amazon), so silence never means "is it still there?".
    const busy = s === 'thinking' || s === 'working';
    if (busy && !stopTicks) stopTicks = earcons?.loop('working', TICK_MS);
    if (!busy) {
      stopTicks?.();
      stopTicks = undefined;
    }
    emit('state', s);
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
    if (text) emit('caption', { who: 'saarathi', text });
    setState('speaking');
    try {
      await player.playUrl(api.promptAudioUrl(key, l), signal);
    } catch {
      if (!signal.aborted && text) await player.speak(text, l, signal);
    }
  }

  /** Audio URL for one chunk: ready, fetched now (tts "first"), or null for browser speech. */
  function audioFor(c: Chunk, signal: AbortSignal): Promise<string | null> {
    if (!c.audio_pending) return Promise.resolve(c.audio_url);
    return api.tts({ lang: c.tts_lang, text: c.text }, signal).then(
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
    setState('speaking');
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
      emit('caption', { who: 'saarathi', text: c.text, textEn: c.text_en });
      try {
        if (url) await player.playUrl(url, signal);
        else await player.speak(c.text, c.tts_lang, signal);
      } catch {
        if (!signal.aborted) await player.speak(c.text, c.tts_lang, signal);
      }
    }
  }

  /** Speaks an English line in the session language through the backend, or the browser if that fails. */
  async function sayEnglish(textEn: string, n: number, signal: AbortSignal) {
    try {
      await playReply(await api.speak({ lang, text_en: textEn }, signal), n, signal);
    } catch (e) {
      if (signal.aborted || isAbort(e)) return;
      emit('caption', { who: 'saarathi', text: textEn });
      await player.speak(textEn, 'en', signal);
    }
  }

  /** A problem the user must hear about (they may not see the screen): shown, and spoken in English. */
  async function sayProblem(text: string) {
    emit('status', text);
    earcons?.play('error');
    await player.speak(text, 'en');
  }

  // ─── Extension ────────────────────────────────────────────────────────────

  function runCommand(cmd: Command, releasedAsin: string | undefined, n: number, signal: AbortSignal) {
    const t = extension.startTask({ name: cmd.name, ...cmd.params } as IntentInput);
    task = t;
    const onAbort = () => t.cancel();
    signal.addEventListener('abort', onAbort, { once: true });
    t.on('progress', (p) => emit('status', p.message));
    t.on('needs_user', (q) => {
      if (q.kind === 'confirm_action') {
        // Only the item the user just said yes to (the backend released exactly this ASIN). Never anything else.
        const ok = releasedAsin !== undefined && q.details?.asin === releasedAsin;
        t.respond(q.requestId, { confirmed: ok });
        return;
      }
      // Sign-in, CAPTCHA or OTP: the extension has focused the Amazon tab and resumes by itself once it's done.
      emit('status', q.prompt);
      if (q.kind === 'login_required') void playPrompt('signin_needed', lang, signal);
      else void sayEnglish(q.prompt, n, signal);
    });
    return t.done.finally(() => {
      signal.removeEventListener('abort', onAbort);
      if (task === t) task = undefined;
    });
  }

  // ─── One turn ─────────────────────────────────────────────────────────────

  async function understandWithRetry(input: { audio?: Blob; text?: string }, signal: AbortSignal) {
    const req = { ...input, capabilities: extension.info?.capabilities, tts: 'first' as const };
    try {
      return await api.understand({ sessionId: await ensureSession(), ...req }, signal);
    } catch (e) {
      // The backend keeps sessions in memory: after a restart ours is gone. Open a new one and try once more.
      if (e instanceof BackendError && e.status === 400 && /session/i.test(e.message))
        return api.understand({ sessionId: await ensureSession(true), ...req }, signal);
      throw e;
    }
  }

  async function runTurn(input: { audio?: Blob; text?: string }) {
    cancelGreeting();
    turn?.abort();
    player.stop();
    const ctl = new AbortController();
    turn = ctl;
    const { signal } = ctl;
    const n = ++turnSeq;
    earcons?.play('heard');
    setState('thinking');
    if (input.text) emit('caption', { who: 'user', text: input.text });

    try {
      const u = await understandWithRetry(input, signal);
      if (signal.aborted) return;
      await handleUnderstanding(u, n, signal);
    } catch (e) {
      if (signal.aborted || isAbort(e)) return;
      earcons?.play('error');
      const offline = e instanceof BackendError && e.status === 0;
      emit(
        'status',
        offline ? 'Cannot reach the Saarathi server.' : `Something went wrong: ${(e as Error).message}`,
      );
      await player.speak(OFFLINE_LINE[lang], lang, signal);
    } finally {
      if (turn === ctl) {
        turn = undefined;
        setState(state === 'off' ? 'off' : 'listening');
      }
    }
  }

  async function handleUnderstanding(u: UnderstandResponse, n: number, signal: AbortSignal) {
    if (u.log.length) emit('log', { turn: n, entries: u.log });
    const heard = u.understanding?.chosen_transcript || u.transcripts[u.lang] || '';
    if (heard && !u.transcripts.typed) emit('caption', { who: 'user', text: heard });
    setLang(u.lang, u.lang_locked);

    if (u.local_action === 'set_speed' && u.speed) {
      player.rate = u.speed;
      emit('rate', player.rate);
    }
    if (u.local_action === 'stop') task?.cancel();

    if (!u.commands.length) {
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
    const body: RespondRequest = { session_id: u.session_id, intent, mode };

    // Start on Amazon straight away; a "now speaking Hindi" prompt plays meanwhile instead of holding it up.
    const started = performance.now();
    const work = (async () => {
      const results: TaskResultPayload[] = [];
      for (const cmd of u.commands) results.push(await runCommand(cmd, released, n, signal));
      return results;
    })();
    work.catch(() => {});
    if (u.play_first) await playPrompt(u.play_first, u.lang, signal);
    if (signal.aborted) return;
    setState('working');
    try {
      const results = await work;
      body.extension_result = intent === 'compare' ? results : results[0];
    } catch (e) {
      if (signal.aborted) return;
      const err = e as { code?: string; message?: string };
      body.extension_error = { code: err.code ?? 'INTERNAL', reason: err.message ?? '' };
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
    const order = locked ? [lang] : GREETING_LANGS;
    if (!handsFree) {
      // Push to talk: each greeting, then how to talk, in that language. Pressing Space cuts it short.
      for (const l of order) {
        if (signal.aborted) break;
        await playPrompt('greeting', l, signal);
        if (!signal.aborted) await playPrompt('press_space', l, signal);
      }
      if (!signal.aborted) setState('listening');
      if (greeting === ctl) greeting = undefined;
      return;
    }
    for (let cycle = 0; cycle < (locked ? 1 : GREETING_CYCLES) && !signal.aborted; cycle++)
      for (const l of order) {
        if (signal.aborted) break;
        setState('speaking');
        await playPrompt('greeting', l, signal);
        if (signal.aborted) break;
        setState('listening');
        await sleep(opts.greetingGapMs ?? 5000, signal);
      }
    if (!signal.aborted) {
      setState('speaking');
      await playPrompt('dormant', locked ? lang : 'en', signal);
      if (!signal.aborted) setState('listening');
    }
    if (greeting === ctl) greeting = undefined;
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
    on(event, cb) {
      const set = listeners.get(event) ?? new Set();
      listeners.set(event, set.add(cb));
      return () => void set.delete(cb);
    },

    async start() {
      if (state !== 'off') return;
      setState('listening');
      earcons?.play('ready');
      const installed = await extension.isInstalled();
      if (!installed)
        emit('status', 'The Saarathi Chrome extension was not found. Searching Amazon will not work.');
      try {
        [prompts] = await Promise.all([api.prompts(), ensureSession()]);
      } catch (e) {
        emit('status', (e as Error).message);
        earcons?.play('error');
        await player.speak(OFFLINE_LINE.en, 'en');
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
      cancelGreeting();
      turn?.abort();
      player.stop();
      if (state !== 'off') setState('listening');
      micWasOn = mic?.listening ?? false;
      if (micWasOn) await mic?.pause();
      try {
        await rec.start();
      } catch (e) {
        if (micWasOn) await mic?.start().catch(() => {});
        void sayProblem(micProblem(e));
        return;
      }
      earcons?.play('ready');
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
