import type {
  AgentEvents,
  AgentState,
  Earcon,
  PushToTalk,
  UnderstandResponse,
  VoiceAgent,
} from '@saarathi/voice-client';
import { describe, expect, it, vi } from 'vitest';
import { DEFAULTS, type Settings } from '../settings';
import type { Event } from '../state/machine';
import { MIC, OFFLINE, connectVoice, stepLabel } from './controller';

function fakeAgent() {
  const handlers = new Map<string, Set<(e: never) => void>>();
  let rate = 1;
  const agent = {
    state: 'off' as AgentState,
    lang: 'en',
    // Like the real agent, setting the rate announces it.
    get rate() {
      return rate;
    },
    set rate(r: number) {
      rate = r;
      emit('rate', r);
    },
    mode: { simpler: false, ageing: false },
    voice: 'female',
    language: undefined,
    on(event: string, cb: (e: never) => void) {
      (handlers.get(event) ?? handlers.set(event, new Set()).get(event)!).add(cb);
      return () => void handlers.get(event)?.delete(cb);
    },
    start: vi.fn(async () => {}),
    stop: vi.fn(),
    setListening: vi.fn(async () => {}),
    sendText: vi.fn(async () => {}),
    sendAudio: vi.fn(async () => {}),
    repeat: vi.fn(async () => {}),
    destroy: vi.fn(async () => {}),
  };
  const emit = <E extends keyof AgentEvents>(event: E, e: AgentEvents[E]) => {
    if (event === 'state') agent.state = e as AgentState;
    handlers.get(event)?.forEach((cb) => (cb as (x: AgentEvents[E]) => void)(e));
  };
  return { agent: agent as unknown as VoiceAgent & typeof agent, emit };
}

function setup({ clip = new Blob(['RIFF']) as Blob | null, mic = true } = {}) {
  const { agent, emit } = fakeAgent();
  const ptt = {
    ready: true,
    open: vi.fn(() => (mic ? Promise.resolve() : Promise.reject(new Error('NotAllowedError')))),
    begin: vi.fn(),
    end: vi.fn(() => clip),
    cancel: vi.fn(),
    close: vi.fn(async () => {}),
  } satisfies PushToTalk;
  const heard: Earcon[] = [];
  const earcons = { volume: 1, enabled: true, play: (e: Earcon) => void heard.push(e) };
  const extension = { isInstalled: vi.fn(async () => true), onStatus: vi.fn(() => () => {}) };
  const events: Event[] = [];
  const saved: Partial<Settings>[] = [];
  const voice = connectVoice({
    agent,
    ptt,
    earcons,
    extension,
    dispatch: (e) => events.push(e),
    onSettings: (p) => saved.push(p),
  });
  const types = () => events.map((e) => e.type);
  return { voice, agent, emit, ptt, heard, events, types, saved, extension };
}

const understood = (u: Partial<UnderstandResponse>): UnderstandResponse => ({
  session_id: 's1',
  lang: 'te',
  lang_locked: true,
  lang_changed: false,
  transcripts: {},
  understanding: null,
  commands: [],
  reply: null,
  local_action: null,
  speed: null,
  play_first: null,
  log: [],
  ...u,
});
const intent = (name: string, transcript = 'పదిహేను వేల లోపు ఫోన్ చూపించు') => ({
  detected_lang: 'te' as const,
  lang_confidence: 0.9,
  chosen_transcript: transcript,
  normalized_query_en: 'show phones under 15000',
  intent: name as never,
  slots: {},
});

describe('voice controller', () => {
  it('starts the session, asks for the microphone and reports the extension', async () => {
    const { voice, events, ptt, agent } = setup();
    await voice.start();
    await Promise.resolve();
    expect(events.slice(0, 2)).toEqual([{ type: 'START' }, { type: 'SUGGEST', phrases: expect.any(Array) }]);
    expect(events).toContainEqual({ type: 'EXTENSION', status: 'connected' });
    expect(ptt.open).toHaveBeenCalled();
    expect(agent.start).toHaveBeenCalled();
  });

  it('shows a problem when the microphone is refused, and typing still works', async () => {
    const { voice, events, agent } = setup({ mic: false });
    await voice.start();
    await vi.waitFor(() => expect(events).toContainEqual({ type: 'FAIL', problem: MIC }));
    voice.say('phones under 15000');
    expect(agent.sendText).toHaveBeenCalledWith('phones under 15000');
  });

  it('turns the greeting into captions and ends it', () => {
    const { emit, events } = setup();
    emit('greeting', true);
    emit('caption', { who: 'saarathi', text: 'నమస్కారం', lang: 'te' });
    emit('state', 'listening');
    emit('greeting', false);
    expect(events).toEqual([
      { type: 'GREET', line: { text: 'నమస్కారం', lang: 'te' } },
      { type: 'GREETING_DONE' },
    ]);
  });

  it('runs a spoken turn: record, send, heard, captions, reply done', () => {
    const { voice, agent, emit, ptt, heard, events, types } = setup();
    voice.talkDown();
    expect(agent.stop).toHaveBeenCalled();
    expect(ptt.begin).toHaveBeenCalled();
    expect(heard).toEqual(['mic open']);
    voice.talkUp();
    expect(agent.sendAudio).toHaveBeenCalled();

    emit('state', 'thinking');
    emit('understood', understood({ understanding: intent('search') }));
    emit('log', {
      turn: 1,
      entries: [
        { stage: 'asr_te', ms: 840 },
        { stage: 'llm_understand', ms: 2100 },
      ],
    });
    emit('state', 'speaking');
    emit('caption', { who: 'saarathi', text: 'ఒకటి.', textEn: 'One.', lang: 'te', index: 1, total: 2 });
    emit('caption', { who: 'saarathi', text: 'రెండు.', textEn: 'Two.', lang: 'te', index: 2, total: 2 });
    emit('state', 'listening');

    expect(types()).toEqual([
      'TALK_DOWN',
      'TALK_UP',
      'HEARD',
      'LANG',
      'SUGGEST',
      'LOG',
      'LOG',
      'SPEAK',
      'LOG',
      'SPEAK',
      'REPLY_DONE',
    ]);
    expect(events[2]).toEqual({
      type: 'HEARD',
      line: { text: 'పదిహేను వేల లోపు ఫోన్ చూపించు', textEn: 'show phones under 15000', lang: 'te' },
    });
    expect(events[3]).toEqual({ type: 'LANG', lang: 'te', locked: true });
    expect(events.find((e) => e.type === 'SPEAK')).toEqual({
      type: 'SPEAK',
      line: { text: 'ఒకటి.', textEn: 'One.', lang: 'te' },
      index: 1,
      total: 2,
    });
    expect(events.at(-1)).toEqual({
      type: 'REPLY_DONE',
      turn: { who: 'saarathi', text: 'ఒకటి. రెండు.', textEn: 'One. Two.', lang: 'te' },
    });
    const lastLog = events.filter((e) => e.type === 'LOG').at(-1) as Extract<Event, { type: 'LOG' }>;
    expect(lastLog.turn.steps.map((s) => s.label)).toEqual(['Speech to text, Telugu', 'Understand']);
    expect(lastLog.turn.pairs).toEqual([
      { en: 'One.', text: 'ఒకటి.', lang: 'te' },
      { en: 'Two.', text: 'రెండు.', lang: 'te' },
    ]);
  });

  it('treats a tap as no request', () => {
    const { voice, agent, heard, types } = setup({ clip: null });
    voice.talkDown();
    voice.talkUp();
    expect(agent.sendAudio).not.toHaveBeenCalled();
    expect(heard).toEqual(['mic open', 'mic closed']);
    expect(types()).toEqual(['TALK_DOWN', 'TALK_UP', 'STOP']);
  });

  it('tags heard Telugu as Telugu even while the session is still English', () => {
    const { emit, events } = setup();
    emit(
      'understood',
      understood({ lang: 'en', lang_locked: false, understanding: intent('clarify', 'నువ్వు ఏమి చేయగలవు') }),
    );
    expect(events[0]).toMatchObject({ type: 'HEARD', line: { lang: 'te' } });
    expect(events[1]).toEqual({ type: 'LANG', lang: 'en', locked: false });
  });

  it('keeps typed words as they were typed', () => {
    const { voice, emit, types } = setup();
    voice.say('  earphones under 2000 ');
    emit(
      'understood',
      understood({ transcripts: { typed: 'earphones under 2000' }, understanding: intent('search', 'x') }),
    );
    expect(types()).toEqual(['TEXT', 'LANG', 'SUGGEST']);
  });

  it('shows the backend being unreachable as offline', () => {
    const { emit, events } = setup();
    emit('error', { kind: 'offline', message: 'Cannot reach the Saarathi server.' });
    emit('error', { kind: 'backend', message: 'Something went wrong: 500.' });
    expect(events[0]).toEqual({ type: 'OFFLINE', problem: OFFLINE });
    expect(events[1]).toMatchObject({ type: 'FAIL', problem: { title: 'Something went wrong' } });
  });

  it('saves a spoken speed change, but not its own', () => {
    const { voice, agent, emit, saved } = setup();
    voice.apply({ ...DEFAULTS, speed: 1.25, ageing: true, language: 'hi', voice: 'male', earconVolume: 0.3 });
    expect(agent.rate).toBe(0.9);
    expect(agent.language).toBe('hi');
    expect(agent.voice).toBe('male');
    expect(saved).toEqual([]);
    emit('rate', 0.85);
    expect(saved).toEqual([{ speed: 0.85 }]);
  });

  it('lets a spoken language switch update the chosen language', () => {
    const { voice, emit, saved } = setup();
    voice.apply({ ...DEFAULTS, language: 'te' });
    emit(
      'understood',
      understood({ lang: 'hi', lang_locked: true, understanding: intent('change_language', 'Hindi') }),
    );
    expect(saved).toEqual([{ language: 'hi' }]);
  });

  it('shows a comparison as a table and other answers as bullets', () => {
    const { emit, events } = setup();
    const table = { caption: 'A and B', columns: ['', 'A', 'B'], rows: [['Price', '1', '2']] };
    emit('display', { heading: null, bullets: [], table, links: [] });
    emit('display', { heading: 'Your cart', bullets: ['Redmi 13 5G'], links: [] });
    expect(events).toEqual([
      { type: 'RESULTS', results: { kind: 'table', heading: 'A and B', table } },
      {
        type: 'RESULTS',
        results: { kind: 'bullets', heading: 'Your cart', bullets: ['Redmi 13 5G'], links: [] },
      },
    ]);
  });

  it('names pipeline steps the way people say them', () => {
    expect(stepLabel({ stage: 'mt_en_hi', ms: 1 })).toBe('English to Hindi');
    expect(stepLabel({ stage: 'tts_te', ms: 1 })).toBe('Text to speech, Telugu');
    expect(stepLabel({ stage: 'extension', ms: 1 })).toBe('Amazon');
    expect(stepLabel({ stage: 'llm_respond', ms: 1 })).toBe('Write the answer');
  });
});
