/**
 * Connects the voice turn loop (@saarathi/voice-client's agent: backend, extension, audio) to the screen's state
 * machine, and the screen's controls back to it. Framework-free: React only renders the state and calls these
 * actions, and the tests drive it with a fake agent.
 */
import type { SaarathiClient } from '@saarathi/extension-client';
import type { Earcons, LogEntry, PushToTalk, VoiceAgent } from '@saarathi/voice-client';
import { speechRate, type Settings } from '../settings';
import {
  scriptLang,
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
  apply(settings: Settings): void;
  destroy(): Promise<void>;
}

/** What the page's controls can do. */
export type Actions = Pick<Voice, 'talkDown' | 'talkUp' | 'stop' | 'say'>;

export interface VoiceDeps {
  agent: VoiceAgent;
  ptt: PushToTalk;
  earcons: Earcons;
  extension: Pick<SaarathiClient, 'isInstalled' | 'onStatus'>;
  dispatch: (e: Event) => void;
  /** Settings changed by voice ("slower", "Hindi"), to save and show. */
  onSettings: (patch: Partial<Settings>) => void;
}

const FIRST = ['Phones under 15,000', 'Earphones under 2,000', 'What can you do?'];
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

const LANG_NAME: Record<Lang, string> = { te: 'Telugu', hi: 'Hindi', en: 'English' };
/** Backend and extension stage names, as people say them. */
export function stepLabel({ stage }: LogEntry): string {
  const [kind, a, b] = stage.split('_');
  const lang = (l?: string) => LANG_NAME[l as Lang] ?? l;
  if (kind === 'asr') return `Speech to text, ${lang(a)}`;
  if (kind === 'tts') return `Text to speech, ${lang(a)}`;
  if (kind === 'mt') return `${lang(a)} to ${lang(b)}`;
  if (stage === 'llm_understand') return 'Understand';
  if (stage === 'llm_respond') return 'Write the answer';
  if (stage === 'extension') return 'Amazon';
  return stage.replaceAll('_', ' ');
}

export function connectVoice({ agent, ptt, earcons, extension, dispatch, onSettings }: VoiceDeps): Voice {
  let greeting = false;
  let typed = false;
  let applying = false;
  let chosen: Settings['language'] = 'auto';
  let agentState = agent.state;
  let reply: Line[] = [];
  let turns = 0;
  let current: PipelineTurn | undefined;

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
  }

  const off = [
    agent.on('greeting', (on) => {
      greeting = on;
      if (!on) dispatch({ type: 'GREETING_DONE' });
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
      // Saying "Hindi" switches language; if one was chosen in settings, the setting follows the voice.
      if (chosen !== 'auto' && u.lang_locked && u.lang !== chosen) onSettings({ language: u.lang });
      const intent = u.understanding?.intent;
      if (intent && SUGGESTIONS[intent]) dispatch({ type: 'SUGGEST', phrases: SUGGESTIONS[intent] });
      current = { n: ++turns, heard, steps: [], pairs: [] };
    }),
    agent.on('log', ({ entries }) => {
      if (!current) return;
      current.steps.push(
        ...entries.map((e): Step => ({
          label: stepLabel(e),
          ms: e.ms,
          ...(e.detail && { detail: e.detail }),
        })),
      );
      log();
    }),
    agent.on('state', (s) => {
      const prev = agentState;
      agentState = s;
      if (greeting) return;
      if (s === 'working') dispatch({ type: 'PROGRESS', stage: 'opening_site', message: '' });
      if (s === 'listening' && (prev === 'thinking' || prev === 'working' || prev === 'speaking'))
        finishReply();
    }),
    agent.on('status', (message) => {
      if (agentState === 'working' && message) dispatch({ type: 'PROGRESS', stage: 'searching', message });
    }),
    agent.on('display', (d) => {
      if (d.table?.columns.length)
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
    agent.on('error', (e) =>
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
      ),
    ),
    agent.on('lang', ({ lang, locked }) => dispatch({ type: 'LANG', lang, locked })),
  ];

  const micFailed = () => dispatch({ type: 'FAIL', problem: MIC });
  const goneOffline = () => dispatch({ type: 'OFFLINE', problem: OFFLINE });
  const backOnline = () => dispatch({ type: 'ONLINE' });
  const win = typeof window === 'undefined' ? undefined : window;

  return {
    async start() {
      dispatch({ type: 'START' });
      dispatch({ type: 'SUGGEST', phrases: FIRST });
      win?.addEventListener('offline', goneOffline);
      win?.addEventListener('online', backOnline);
      void extension
        .isInstalled()
        .then((ok) => dispatch({ type: 'EXTENSION', status: ok ? 'connected' : 'missing' }));
      off.push(
        extension.onStatus((s) =>
          dispatch({ type: 'EXTENSION', status: s.connected ? 'connected' : 'reload' }),
        ),
      );
      ptt.open().catch(micFailed); // Chrome asks for the microphone now, while the greeting plays
      await agent.start();
    },
    talkDown() {
      agent.stop(); // talking always wins: the greeting, a reply or a running task stops
      dispatch({ type: 'TALK_DOWN' });
      earcons.play('mic open');
      if (ptt.ready) ptt.begin();
      else ptt.open().then(() => ptt.begin(), micFailed);
    },
    talkUp() {
      const wav = ptt.end();
      dispatch({ type: 'TALK_UP' });
      if (wav) return void agent.sendAudio(wav);
      earcons.play('mic closed'); // a tap, not speech
      dispatch({ type: 'STOP' });
    },
    stop() {
      agent.stop();
      ptt.cancel();
      dispatch({ type: 'STOP' });
    },
    say(text) {
      if (!text.trim()) return;
      typed = true;
      dispatch({ type: 'TEXT', text: text.trim() });
      void agent.sendText(text);
    },
    apply(s) {
      chosen = s.language;
      applying = true;
      agent.rate = speechRate(s);
      applying = false;
      agent.mode = { simpler: s.simpler, ageing: s.ageing };
      agent.voice = s.voice;
      agent.language = s.language === 'auto' ? undefined : s.language;
      earcons.volume = s.earconVolume;
    },
    async destroy() {
      off.forEach((f) => f());
      win?.removeEventListener('offline', goneOffline);
      win?.removeEventListener('online', backOnline);
      await agent.destroy();
      await ptt.close();
    },
  };
}
