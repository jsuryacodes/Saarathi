/**
 * Typed client for the Saarathi backend (backend/BACKEND.md §4). These types mirror backend/app/schemas.py,
 * which is the contract: change that file first, then this one.
 */

export type Lang = 'te' | 'hi' | 'en';
export type TtsMode = 'first' | 'all' | 'none';
export type Gender = 'female' | 'male';
export type FixedPromptKey =
  /** The three shopping modes, read out after Start when the page shows the choice. */
  | 'choose_modes'
  | 'greeting'
  | 'didnt_catch'
  | 'lang_confirm'
  | 'confirm_cart'
  | 'connection_slow'
  | 'dormant'
  | 'signin_needed'
  | 'goodbye'
  | 'press_space'
  // The extension's progress, by stage (BACKEND.md §4).
  | 'progress_opening_site'
  | 'progress_opening_cart'
  | 'progress_searching'
  | 'progress_reading_results'
  | 'progress_reading_cart'
  | 'progress_reading_more'
  | 'progress_ranking'
  | 'progress_opening_product'
  | 'progress_reading_details'
  | 'progress_adding'
  | 'progress_verifying'
  | 'progress_still_working'
  | 'progress_resumed';
export type BackendIntent =
  | 'search'
  | 'product_details'
  | 'reviews'
  | 'similar'
  | 'compare'
  | 'add_to_cart'
  | 'remove_from_cart'
  | 'confirm'
  | 'deny'
  | 'get_cart'
  | 'repeat'
  | 'help'
  | 'cancel'
  | 'set_speed'
  | 'explain_simpler'
  | 'change_language'
  | 'clarify'
  /** The shopping modes the user picked (`slots.modes`), only while `expect: 'modes'` is sent. */
  | 'choose_modes'
  | 'goodbye';

/** Shopping modes: voice-first, easy control / hands-free (tremors), guide + easy to read (older adults). */
export type ShoppingMode = 'voice' | 'motor' | 'guided';

export interface LogEntry {
  stage: string;
  ms: number;
  detail?: string | null;
}

export interface Command {
  name: string;
  params: Record<string, unknown>;
}

export interface Chunk {
  text_en: string;
  text: string;
  audio_url: string | null;
  /** Language of `text` (en when MT failed): use it for /api/tts and for browser speech. */
  tts_lang: Lang;
  /** True: no audio yet, fetch it with /api/tts. False with audio_url null: TTS failed, use browser speech. */
  audio_pending: boolean;
}

export interface Table {
  caption: string;
  columns: string[];
  rows: string[][];
  summary_en?: string | null;
}

export interface Display {
  heading?: string | null;
  bullets: string[];
  table?: Table | null;
  links: { href: string; label: string }[];
}

export interface Reply {
  lang: Lang;
  chunks: Chunk[];
  display: Display;
  degraded: string[];
  log: LogEntry[];
}

export interface Understanding {
  detected_lang: Lang | 'unknown';
  lang_confidence: number;
  chosen_transcript: string;
  normalized_query_en: string;
  intent: BackendIntent;
  slots: Record<string, unknown>;
  clarify_question_en?: string | null;
}

export interface UnderstandResponse {
  session_id: string;
  lang: Lang;
  lang_locked: boolean;
  lang_changed: boolean;
  transcripts: Record<string, string>;
  understanding: Understanding | null;
  commands: Command[];
  reply: Reply | null;
  /** end: play the reply, then end the session (the user said goodbye). */
  local_action: 'set_speed' | 'stop' | 'end' | null;
  speed: number | null;
  play_first: FixedPromptKey | null;
  log: LogEntry[];
}

export interface Mode {
  simpler: boolean;
  ageing: boolean;
}

export interface RespondRequest {
  session_id: string;
  intent: BackendIntent;
  extension_result?: unknown;
  extension_error?: { code: string; reason: string };
  mode: Mode;
  gender?: Gender;
  tts?: TtsMode;
}

export interface Session {
  session_id: string;
  lang: Lang;
  lang_locked: boolean;
}

export type FixedPrompts = Record<FixedPromptKey, Record<Lang, string>>;

/** The backend answered with an error, or could not be reached (status 0). */
export class BackendError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = 'BackendError';
  }
}

export interface BackendApi {
  readonly baseUrl: string;
  createSession(): Promise<Session>;
  prompts(): Promise<FixedPrompts>;
  understand(
    req: {
      sessionId: string;
      audio?: Blob;
      text?: string;
      capabilities?: string[];
      tts?: TtsMode;
      lang?: Lang;
      /** 'modes': the user is choosing shopping modes, so "one and three" is a choice, not a request. */
      expect?: 'modes';
    },
    signal?: AbortSignal,
  ): Promise<UnderstandResponse>;
  respond(req: RespondRequest, signal?: AbortSignal): Promise<Reply>;
  tts(
    req: { lang: Lang; text: string; gender?: Gender },
    signal?: AbortSignal,
  ): Promise<{ audio_url: string }>;
  /** Any English text → normalised, translated to `lang` and chunked, like a reply. */
  speak(
    req: { lang: Lang; text_en: string; tts?: TtsMode; gender?: Gender },
    signal?: AbortSignal,
  ): Promise<Reply>;
  /** URL of a pre-recorded fixed prompt (served by the backend from baked_audio/). */
  promptAudioUrl(key: FixedPromptKey, lang: Lang): string;
}

export function createBackendApi(baseUrl: string): BackendApi {
  const base = baseUrl.replace(/\/+$/, '');

  async function call<T>(path: string, init: RequestInit): Promise<T> {
    let r: Response;
    try {
      r = await fetch(`${base}${path}`, init);
    } catch (e) {
      if ((e as Error).name === 'AbortError') throw e;
      throw new BackendError(0, `Cannot reach the Saarathi server at ${base}.`);
    }
    if (!r.ok) {
      const detail = await r
        .json()
        .then((j: { detail?: unknown }) =>
          typeof j.detail === 'string' ? j.detail : JSON.stringify(j.detail),
        )
        .catch(() => r.statusText);
      throw new BackendError(r.status, detail);
    }
    return (await r.json()) as T;
  }
  const json = (body: unknown, signal?: AbortSignal): RequestInit => ({
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal,
  });

  return {
    baseUrl: base,
    createSession: () => call('/api/session', { method: 'POST' }),
    prompts: () => call('/api/prompts', { method: 'GET' }),
    understand({ sessionId, audio, text, capabilities, tts, lang, expect }, signal) {
      const fd = new FormData();
      fd.append('session_id', sessionId);
      if (audio) fd.append('audio', audio, 'speech.wav');
      if (text !== undefined) fd.append('text', text);
      if (capabilities?.length) fd.append('capabilities', capabilities.join(','));
      if (tts) fd.append('tts', tts);
      if (lang) fd.append('lang', lang);
      if (expect) fd.append('expect', expect);
      return call('/api/understand', { method: 'POST', body: fd, signal });
    },
    respond: (req, signal) => call('/api/respond', json(req, signal)),
    tts: (req, signal) => call('/api/tts', json(req, signal)),
    speak: (req, signal) => call('/api/speak', json(req, signal)),
    promptAudioUrl: (key, lang) => `${base}/audio/${lang}/${key}.wav`,
  };
}
