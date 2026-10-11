import type { Item, StatusPayload } from '@saarathi/extension-client';
import type {
  AgentEvents,
  AgentState,
  Earcon,
  Listener,
  ListenerEvents,
  PushToTalk,
  UnderstandResponse,
  VoiceAgent,
} from '@saarathi/voice-client';
import { describe, expect, it, vi } from 'vitest';
import { DEFAULTS, type Settings } from '../settings';
import type { Event } from '../state/machine';
import {
  EXTENSION_MISSING,
  EXTENSION_UPDATED,
  MIC,
  OFFLINE,
  TASK_PROBLEMS,
  connectVoice,
  stepLabel,
} from './controller';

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
    quiet: false,
    on(event: string, cb: (e: never) => void) {
      (handlers.get(event) ?? handlers.set(event, new Set()).get(event)!).add(cb);
      return () => void handlers.get(event)?.delete(cb);
    },
    start: vi.fn(async () => {}),
    stop: vi.fn(),
    hush: vi.fn(),
    say: vi.fn(async () => {}),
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

function setup({
  clip = new Blob(['RIFF']) as Blob | null,
  mic = true,
  installed = true,
  chooseModes = false,
  vadWorks = true,
} = {}) {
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
  let status: (s: StatusPayload) => void = () => {};
  const extension = {
    isInstalled: vi.fn(async () => installed),
    onStatus: vi.fn((cb: (s: StatusPayload) => void) => ((status = cb), () => {})),
  };
  // Hands-free: the voice detector, and what it tells the controller.
  let hears: ListenerEvents | undefined;
  const vad = {
    listening: false as boolean,
    start: vi.fn(async () => {
      if (!vadWorks) throw new Error('NotAllowedError');
      vad.listening = true;
    }),
    pause: vi.fn(async () => void (vad.listening = false)),
    setStrict: vi.fn(),
    destroy: vi.fn(async () => {}),
  } satisfies Listener;
  const events: Event[] = [];
  const saved: Partial<Settings>[] = [];
  const modes: string[][] = [];
  const voice = connectVoice({
    agent,
    ptt,
    earcons,
    extension,
    vad: (e) => ((hears = e), vad),
    dispatch: (e) => events.push(e),
    onSettings: (p) => saved.push(p),
    chooseModes,
    onModes: (m) => modes.push(m),
  });
  const types = () => events.map((e) => e.type);
  const setStatus = (connected: boolean) => status({ connected, busy: false, agentTabOpen: false });
  const user = () => hears!;
  return { voice, agent, emit, ptt, heard, events, types, saved, modes, extension, setStatus, vad, user };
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
const intent = (name: string, transcript = 'పదిహేను వేల లోపు ఫోన్ చూపించు', slots = {}) => ({
  detected_lang: 'te' as const,
  lang_confidence: 0.9,
  chosen_transcript: transcript,
  normalized_query_en: 'show phones under 15000',
  intent: name as never,
  slots,
});
const item = (rank: number, asin: string, spokenTitle: string, price: string): Item => ({
  asin,
  rank,
  title: spokenTitle,
  spokenTitle,
  price: { amount: 0, currency: 'INR', display: price },
  isSponsored: false,
  url: `https://www.amazon.in/dp/${asin}`,
  score: 0.9,
  reasons: [],
});
const ITEMS = [
  item(1, 'B0AAAAAAAA', 'Redmi 13 5G', '₹13,999'),
  item(2, 'B0BBBBBBBB', 'Motorola G57 Power 5G', '₹14,999'),
  item(3, 'B0CCCCCCCC', 'Samsung M15', '₹12,499'),
];
const searchResult = {
  status: 'ok' as const,
  intent: 'search_product' as const,
  summary: '',
  data: { query: 'phone', filters: {}, totalSeen: 19, totalAfterFilter: 16, pagesRead: 1, items: ITEMS },
};
const link = (i: Item) => ({ href: i.url, label: i.title });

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
    expect(agent.hush).toHaveBeenCalled();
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
      'INTENT',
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
    expect(agent.stop).toHaveBeenCalled();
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
    expect(types()).toEqual(['TEXT', 'LANG', 'INTENT', 'SUGGEST']);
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

  it('shows the extension’s progress with the line spoken for it', () => {
    const { emit, events } = setup();
    emit('progress', {
      stage: 'searching',
      message: 'Searching Amazon for phone.',
      command: 'search_product',
      text: 'అమెజాన్‌లో వెతుకుతున్నాను.',
      lang: 'te',
    });
    expect(events).toEqual([
      {
        type: 'PROGRESS',
        command: 'search_product',
        stage: 'searching',
        message: 'అమెజాన్‌లో వెతుకుతున్నాను.',
        lang: 'te',
      },
    ]);
  });

  it('lists the extension’s items, the ones and in the order the backend chose', () => {
    const { emit, events } = setup();
    emit('understood', understood({ understanding: intent('search') }));
    emit('extension', { results: [searchResult] });
    emit('display', {
      heading: 'Phones under 15000',
      bullets: ['…', '…'],
      links: [link(ITEMS[1]!), link(ITEMS[0]!)],
    });
    expect(events.at(-1)).toEqual({
      type: 'RESULTS',
      results: { kind: 'list', heading: 'Phones under 15000', items: [ITEMS[1], ITEMS[0]] },
    });
  });

  it('shows the item, price and quantity while the backend asks before adding to the cart', () => {
    const { emit, events, types } = setup();
    emit('understood', understood({ understanding: intent('search') }));
    emit('extension', { results: [searchResult] });
    const question = {
      lang: 'te' as const,
      chunks: [{} as never],
      display: { bullets: [], links: [] },
      degraded: [],
      log: [],
    };
    emit(
      'understood',
      understood({
        understanding: intent('add_to_cart', 'రెండోది కార్ట్‌లో వేయి', { item_ref: 2, quantity: 2 }),
        reply: question,
      }),
    );
    expect(events.at(-1)).toEqual({
      type: 'ASK_CONFIRM',
      confirm: { title: 'Motorola G57 Power 5G', price: '₹14,999', quantity: 2 },
    });
    // Nothing to show when the backend couldn't find the item either (it asks "which product?").
    emit(
      'understood',
      understood({ understanding: intent('add_to_cart', 'x', { item_ref: 9 }), reply: question }),
    );
    expect(types().filter((t) => t === 'ASK_CONFIRM')).toHaveLength(1);
  });

  it('passes Amazon’s questions on: its own cart question, sign-in, and when it carries on', () => {
    const { emit, events } = setup();
    emit('extension', { results: [searchResult] });
    const q = { requestId: 'r1', prompt: 'Add?', timeoutMs: 60000 };
    emit('question', {
      ...q,
      kind: 'confirm_action',
      details: { asin: 'B0CCCCCCCC', title: 'Samsung Galaxy M15 5G Prime Edition (Blue, 6GB)', quantity: 1 },
    });
    emit('question', { ...q, kind: 'login_required', prompt: 'Amazon wants you to sign in.' });
    emit('question', null);
    expect(events).toEqual([
      { type: 'ASK_CONFIRM', confirm: { title: 'Samsung M15', price: '₹12,499', quantity: 1 } },
      { type: 'HANDOFF', handoff: { kind: 'login_required', prompt: 'Amazon wants you to sign in.' } },
      { type: 'HANDOFF_CLEARED' },
    ]);
  });

  it('shows an extension problem once Saarathi has said it; answers are not problems', () => {
    const { emit, events } = setup();
    const turn = (code: string) => {
      emit('understood', understood({ understanding: intent('search') }));
      emit('state', 'working');
      emit('extension', { error: { code, reason: '' } });
      emit('state', 'speaking');
      emit('caption', { who: 'saarathi', text: 'Sorry.', lang: 'en' });
      emit('state', 'listening');
    };
    turn('NAVIGATION_FAILED');
    expect(events.slice(-2).map((e) => e.type)).toEqual(['REPLY_DONE', 'FAIL']);
    expect(events.at(-1)).toEqual({ type: 'FAIL', problem: TASK_PROBLEMS.NAVIGATION_FAILED });
    turn('USER_DECLINED');
    expect(events.at(-1)?.type).toBe('REPLY_DONE');
  });

  it('says and shows a missing or outdated extension after the greeting, once', async () => {
    const { voice, emit, events, agent, setStatus } = setup({ installed: false });
    await voice.start();
    await Promise.resolve();
    expect(events).not.toContainEqual(expect.objectContaining({ type: 'FAIL' }));
    emit('greeting', true);
    emit('greeting', false);
    expect(events).toContainEqual({ type: 'FAIL', problem: EXTENSION_MISSING });
    expect(agent.say).toHaveBeenCalledWith(expect.stringContaining('install'));
    setStatus(false);
    setStatus(false);
    expect(events.filter((e) => e.type === 'FAIL')).toEqual([
      { type: 'FAIL', problem: EXTENSION_MISSING },
      { type: 'FAIL', problem: EXTENSION_UPDATED },
    ]);
    expect(agent.say).toHaveBeenCalledTimes(2);
  });

  it('hands-free: voice detection replaces Space, and Space only silences Saarathi', async () => {
    const { voice, agent, ptt, vad, user, heard, events, types } = setup();
    voice.apply({ ...DEFAULTS, talkMode: 'handsfree' });
    await voice.start();
    await vi.waitFor(() => expect(events).toContainEqual({ type: 'HANDSFREE', on: true }));
    expect(vad.start).toHaveBeenCalled();
    expect(ptt.open).not.toHaveBeenCalled();
    expect(heard).toEqual(['mic open']);
    events.length = 0;

    // The user talks over Saarathi: it goes quiet at once, and the clip is sent when they pause.
    user().onSpeechStart();
    expect(agent.hush).toHaveBeenCalledTimes(1);
    const wav = new Blob(['RIFF']);
    user().onSpeech(wav, 1.2);
    expect(agent.sendAudio).toHaveBeenCalledWith(wav);
    expect(types()).toEqual(['TALK_DOWN', 'TALK_DOWN', 'TALK_UP']);

    // Space: silence, no recording.
    voice.talkDown();
    voice.talkUp();
    expect(agent.hush).toHaveBeenCalledTimes(2);
    expect(ptt.begin).not.toHaveBeenCalled();
    expect(agent.sendAudio).toHaveBeenCalledTimes(1);
  });

  it('hands-free: Esc while the user talks drops what they said', async () => {
    const { voice, agent, user, events } = setup();
    voice.apply({ ...DEFAULTS, talkMode: 'handsfree' });
    await voice.start();
    await vi.waitFor(() => expect(events).toContainEqual({ type: 'HANDSFREE', on: true }));
    user().onSpeechStart();
    voice.stop();
    user().onSpeech(new Blob(['RIFF']), 1);
    expect(agent.sendAudio).not.toHaveBeenCalled();
    expect(events.at(-1)).toEqual({ type: 'STOP' });
    user().onSpeech(new Blob(['RIFF']), 1); // the next one goes through
    expect(agent.sendAudio).toHaveBeenCalledTimes(1);
  });

  it('hands-free: needs clearer speech to interrupt while Saarathi is busy', async () => {
    const { voice, emit, vad, events } = setup();
    voice.apply({ ...DEFAULTS, talkMode: 'handsfree' });
    await voice.start();
    await vi.waitFor(() => expect(events).toContainEqual({ type: 'HANDSFREE', on: true }));
    emit('state', 'speaking');
    expect(vad.setStrict).toHaveBeenLastCalledWith(true);
    emit('state', 'listening');
    expect(vad.setStrict).toHaveBeenLastCalledWith(false);
  });

  it('switches talk mode mid-session, and falls back to push to talk if the detector fails', async () => {
    const { voice, vad, ptt, events } = setup();
    await voice.start();
    expect(ptt.open).toHaveBeenCalledTimes(1);
    voice.apply({ ...DEFAULTS, talkMode: 'handsfree' });
    await vi.waitFor(() => expect(events).toContainEqual({ type: 'HANDSFREE', on: true }));
    expect(ptt.close).toHaveBeenCalled();
    voice.apply({ ...DEFAULTS, talkMode: 'push' });
    await vi.waitFor(() => expect(events.at(-1)).toEqual({ type: 'HANDSFREE', on: false }));
    expect(vad.pause).toHaveBeenCalled();
    expect(ptt.open).toHaveBeenCalledTimes(2);

    const broken = setup({ vadWorks: false });
    broken.voice.apply({ ...DEFAULTS, talkMode: 'handsfree' });
    await broken.voice.start();
    await vi.waitFor(() => expect(broken.events).toContainEqual({ type: 'FAIL', problem: MIC }));
    broken.voice.talkDown(); // Space records instead
    expect(broken.ptt.begin).toHaveBeenCalled();
  });

  it('lists the extension’s stages in its behind-the-scenes step', () => {
    const { emit, events } = setup();
    emit('understood', understood({ understanding: intent('search') }));
    for (const stage of ['searching', 'reading_results', 'reading_results', 'ranking'] as const)
      emit('progress', { stage, message: '', command: 'search_product', text: '', lang: 'en' });
    emit('log', { turn: 1, entries: [{ stage: 'extension', ms: 6300, detail: 'search_product' }] });
    const log = events.filter((e) => e.type === 'LOG').at(-1) as Extract<Event, { type: 'LOG' }>;
    expect(log.turn.steps).toEqual([
      { label: 'Amazon', ms: 6300, detail: 'search_product: searching, reading results, ranking' },
    ]);
  });

  it('lets the screen reader read replies: Saarathi goes quiet; R repeats; help is spoken', () => {
    const { voice, agent } = setup();
    voice.apply({ ...DEFAULTS, srReadsReplies: true });
    expect(agent.quiet).toBe(true);
    voice.repeat();
    expect(agent.repeat).toHaveBeenCalled();
    voice.tell('Hold Space and talk.');
    expect(agent.say).toHaveBeenCalledWith('Hold Space and talk.');
  });

  it('names pipeline steps the way people say them', () => {
    expect(stepLabel({ stage: 'mt_en_hi', ms: 1 })).toBe('English to Hindi');
    expect(stepLabel({ stage: 'tts_te', ms: 1 })).toBe('Text to speech, Telugu');
    expect(stepLabel({ stage: 'extension', ms: 1 })).toBe('Amazon');
    expect(stepLabel({ stage: 'llm_respond', ms: 1 })).toBe('Write the answer');
    expect(stepLabel({ stage: 'llm_clean_product', ms: 1 })).toBe('Tidy the product details');
  });

  describe('shopping modes', () => {
    it('opens with the choice, takes a spoken one, and starts shopping', async () => {
      const { voice, agent, emit, events, modes } = setup({ chooseModes: true });
      await voice.start();
      expect(agent.greetingKey).toBe('choose_modes');
      expect(agent.expect).toBe('modes');
      expect(events).toContainEqual({ type: 'CHOOSING', on: true });
      expect(events).toContainEqual({ type: 'SUGGEST', phrases: ['One', 'Two and three', 'All three'] });

      emit(
        'understood',
        understood({ understanding: intent('choose_modes', 'ఒకటి మూడు', { modes: ['voice', 'guided'] }) }),
      );
      expect(modes).toEqual([['voice', 'guided']]);
      expect(agent.expect).toBeUndefined();
      expect(agent.greetingKey).toBe('greeting');
      expect(events.at(-2)).toEqual({ type: 'CHOOSING', on: false });
    });

    it('a product request ends the choice with what is ticked, a question does not', async () => {
      const { voice, agent, emit, modes, events } = setup({ chooseModes: true });
      await voice.start();
      emit('understood', understood({ understanding: intent('help') }));
      expect(agent.expect).toBe('modes');
      emit('understood', understood({ understanding: intent('search') }));
      expect(agent.expect).toBeUndefined();
      expect(modes).toEqual([]);
      expect(events.filter((e) => e.type === 'CHOOSING')).toEqual([
        { type: 'CHOOSING', on: true },
        { type: 'CHOOSING', on: false },
      ]);
    });

    it('"Start shopping" sends the ticked numbers, so the backend confirms them in the user language', async () => {
      const { voice, agent, emit, events } = setup({ chooseModes: true });
      await voice.start();
      voice.finishChoosing(['motor', 'guided']);
      expect(agent.sendText).toHaveBeenCalledWith('2 and 3');
      expect(events).toContainEqual({ type: 'TEXT', text: '2 and 3' });
      expect(agent.expect).toBe('modes'); // still choosing until the backend answers
      emit(
        'understood',
        understood({ understanding: intent('choose_modes', '2 and 3', { modes: ['motor', 'guided'] }) }),
      );
      expect(agent.expect).toBeUndefined();
      voice.finishChoosing([]);
      expect(agent.sendText).toHaveBeenCalledTimes(1); // closed: nothing more is sent
    });

    it('with no server, shopping starts with what is ticked', async () => {
      const { voice, agent, emit, events } = setup({ chooseModes: true });
      await voice.start();
      emit('error', { kind: 'offline', message: 'Cannot reach the Saarathi server.' });
      expect(agent.expect).toBeUndefined();
      expect(events).toContainEqual({ type: 'CHOOSING', on: false });
    });
  });
});
