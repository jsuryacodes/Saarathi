import { describe, expect, it, vi } from 'vitest';
import type { NeedsUserPayload, SaarathiClient, TaskResultPayload } from '@saarathi/extension-client';
import { createVoiceAgent, progressPrompt, type AgentEvents } from './agent';
import { BackendError, type BackendApi, type Chunk, type Reply, type UnderstandResponse } from './api';
import type { Earcon, Earcons } from './earcons';
import type { Player } from './player';

const chunk = (text: string, extra: Partial<Chunk> = {}): Chunk => ({
  text_en: text,
  text,
  audio_url: `https://s3/${text}.wav`,
  tts_lang: 'en',
  audio_pending: false,
  ...extra,
});
const reply = (...chunks: Chunk[]): Reply => ({
  lang: 'en',
  chunks,
  display: { bullets: [], links: [] },
  degraded: [],
  log: [],
});
const understood = (u: Partial<UnderstandResponse>): UnderstandResponse => ({
  session_id: 's1',
  lang: 'en',
  lang_locked: true,
  lang_changed: false,
  transcripts: { typed: 'x' },
  understanding: null,
  commands: [],
  reply: null,
  local_action: null,
  speed: null,
  play_first: null,
  log: [],
  ...u,
});
const withIntent = (intent: string, commands: UnderstandResponse['commands']) =>
  understood({
    commands,
    understanding: {
      detected_lang: 'en',
      lang_confidence: 1,
      chosen_transcript: 'x',
      normalized_query_en: 'x',
      intent: intent as never,
      slots: {},
    },
  });

function fakeApi(over: Partial<BackendApi> = {}): BackendApi {
  return {
    baseUrl: 'http://b',
    createSession: vi.fn(async () => ({ session_id: 's1', lang: 'en' as const, lang_locked: false })),
    prompts: vi.fn(async () => ({}) as never),
    understand: vi.fn(async () => understood({})),
    respond: vi.fn(async () => reply(chunk('done'))),
    tts: vi.fn(async ({ text }) => ({ audio_url: `https://s3/tts-${text}.wav` })),
    speak: vi.fn(async ({ text_en }) => reply(chunk(text_en))),
    promptAudioUrl: (key, lang) => `http://b/audio/${lang}/${key}.wav`,
    ...over,
  };
}

function fakePlayer(): Player & { played: string[] } {
  const played: string[] = [];
  return {
    played,
    rate: 1,
    playing: false,
    playUrl: vi.fn(async (url: string) => void played.push(url)),
    speak: vi.fn(async (text: string) => void played.push(`speak:${text}`)),
    canSpeak: vi.fn(() => false),
    stop: vi.fn(),
  };
}

type Script = (t: {
  needsUser(q: Partial<NeedsUserPayload>): void;
  progress(stage: string, message: string): void;
  /** Resolves with the page's answer to a question. */
  answer(): Promise<unknown>;
  resolve(r: Partial<TaskResultPayload>): void;
  reject(e: { code: string; message: string }): void;
}) => void | Promise<void>;

function fakeExtension(script: Record<string, Script>) {
  const started: { name: string; params: unknown }[] = [];
  const responses: unknown[] = [];
  const cancelled: string[] = [];
  const ext = {
    info: { extensionVersion: '0.1.0', protocolVersion: 1, capabilities: ['search_product'] },
    status: undefined,
    isInstalled: async () => true,
    onStatus: () => () => {},
    destroy: () => {},
    startTask(intent: { name: string }) {
      const { name, ...params } = intent;
      started.push({ name, params });
      const handlers: Record<string, ((e: unknown) => void)[]> = {};
      let resolve!: (r: unknown) => void;
      let reject!: (e: unknown) => void;
      const done = new Promise((res, rej) => ((resolve = res), (reject = rej)));
      done.catch(() => {});
      let answered: (a: unknown) => void = () => {};
      queueMicrotask(() =>
        script[name]?.({
          needsUser: (q) => handlers.needs_user?.forEach((h) => h({ requestId: 'r1', prompt: '?', ...q })),
          progress: (stage, message) => handlers.progress?.forEach((h) => h({ stage, message })),
          answer: () => new Promise((r) => (answered = r)),
          resolve: (r) => resolve({ status: 'ok', intent: name, summary: '', data: {}, ...r }),
          reject: (e) => reject(Object.assign(new Error(e.message), { code: e.code })),
        }),
      );
      return {
        id: `t${started.length}`,
        done,
        on: (ev: string, cb: (e: unknown) => void) => ((handlers[ev] ??= []).push(cb), () => {}),
        respond: (_id: string, a: unknown) => (responses.push(a), answered(a)),
        cancel: () => {
          cancelled.push(name);
          reject(Object.assign(new Error('Stopped.'), { code: 'CANCELLED' }));
        },
      };
    },
  };
  return { ext: ext as unknown as SaarathiClient, started, responses, cancelled };
}

function fakeEarcons(): Earcons & { heard: Earcon[] } {
  const heard: Earcon[] = [];
  return { heard, volume: 1, enabled: true, play: (e) => void heard.push(e) };
}

const setup = (api: BackendApi, script: Record<string, Script> = {}, audioWaitMs?: number) => {
  const player = fakePlayer();
  const earcons = fakeEarcons();
  const x = fakeExtension(script);
  const agent = createVoiceAgent({ api, extension: x.ext, player, earcons, greeting: false, audioWaitMs });
  const seen = <E extends keyof AgentEvents>(event: E) => {
    const all: AgentEvents[E][] = [];
    agent.on(event, (e) => void all.push(e));
    return all;
  };
  return { agent, player, earcons, seen, ...x };
};

describe('voice agent turn loop', () => {
  it('runs commands on the extension, then speaks the reply, fetching pending audio', async () => {
    const api = fakeApi({
      understand: vi.fn(async () =>
        withIntent('search', [{ name: 'search_product', params: { query: 'phone', maxPrice: 15000 } }]),
      ),
      respond: vi.fn(async () => reply(chunk('one'), chunk('two', { audio_url: null, audio_pending: true }))),
    });
    const { agent, player, started } = setup(api, {
      search_product: (t) => t.resolve({ data: { items: [] } as never }),
    });
    await agent.sendText('phones under 15000');

    expect(started).toEqual([{ name: 'search_product', params: { query: 'phone', maxPrice: 15000 } }]);
    expect(api.respond).toHaveBeenCalledWith(
      expect.objectContaining({ session_id: 's1', intent: 'search', extension_result: expect.anything() }),
      expect.anything(),
    );
    expect(player.played).toEqual(['https://s3/one.wav', 'https://s3/tts-two.wav']);
    expect(agent.state).toBe('listening');
  });

  it('confirms the cart question only for the ASIN the backend released', async () => {
    const api = fakeApi({
      understand: vi.fn(async () =>
        withIntent('confirm', [{ name: 'add_to_cart', params: { asin: 'B0AAAAAAAA' } }]),
      ),
    });
    const { agent, responses } = setup(api, {
      add_to_cart: (t) => {
        t.needsUser({ kind: 'confirm_action', details: { asin: 'B0AAAAAAAA' } });
        t.resolve({});
      },
    });
    await agent.sendText('yes');
    expect(responses).toEqual([{ confirmed: true }]);
  });

  it('asks the user about a cart question for any other product, and adds it only on their yes', async () => {
    const api = fakeApi({
      understand: vi
        .fn()
        .mockResolvedValueOnce(
          withIntent('confirm', [{ name: 'add_to_cart', params: { asin: 'B0AAAAAAAA' } }]),
        )
        .mockResolvedValueOnce(withIntent('confirm', [])),
    });
    const { agent, responses, cancelled, seen } = setup(api, {
      add_to_cart: async (t) => {
        t.needsUser({
          kind: 'confirm_action',
          prompt: 'Add Moto G, ₹9,999?',
          details: { asin: 'B0BBBBBBBB' },
        });
        await t.answer();
        t.resolve({});
      },
    });
    const questions = seen('question');
    const turn = agent.sendText('yes');
    await vi.waitFor(() => expect(questions).toHaveLength(1));
    expect(agent.state).toBe('working');
    expect(api.speak).toHaveBeenCalledWith(
      expect.objectContaining({ text_en: 'Add Moto G, ₹9,999?' }),
      expect.anything(),
    );
    await agent.sendText('yes'); // the answer: understood, but the turn waiting on Amazon carries on
    await turn;
    expect(responses).toEqual([{ confirmed: true }]);
    expect(questions).toEqual([expect.objectContaining({ kind: 'confirm_action' }), null]);
    expect(cancelled).toEqual([]);
    expect(api.respond).toHaveBeenCalledTimes(1);
  });

  it('takes anything but a yes to that question as a no', async () => {
    const api = fakeApi({
      understand: vi
        .fn()
        .mockResolvedValueOnce(
          withIntent('search', [{ name: 'add_to_cart', params: { asin: 'B0AAAAAAAA' } }]),
        )
        .mockResolvedValueOnce(withIntent('search', [{ name: 'search_product', params: { query: 'tv' } }])),
    });
    const { agent, responses, started, seen } = setup(api, {
      add_to_cart: async (t) => {
        // Not released by a spoken yes this turn: never answered for the user.
        t.needsUser({ kind: 'confirm_action', details: { asin: 'B0AAAAAAAA' } });
        await t.answer();
        t.reject({ code: 'USER_DECLINED', message: 'Okay.' });
      },
    });
    const questions = seen('question');
    const turn = agent.sendText('add it');
    await vi.waitFor(() => expect(questions).toHaveLength(1));
    await agent.sendText('show me tvs');
    await turn;
    expect(responses).toEqual([{ confirmed: false }]);
    expect(started.map((s) => s.name)).toEqual(['add_to_cart']);
  });

  it('hands sign-in to the user, keeps the task through push to talk, and carries on', async () => {
    const api = fakeApi({
      prompts: vi.fn(async () => ({ progress_resumed: { en: 'Thanks. Carrying on.' } }) as never),
      understand: vi.fn(async () =>
        withIntent('search', [{ name: 'search_product', params: { query: 'tv' } }]),
      ),
    });
    let signedIn!: () => void;
    const { agent, player, cancelled, earcons, seen } = setup(api, {
      search_product: async (t) => {
        t.needsUser({ kind: 'login_required', prompt: 'Amazon wants you to sign in.' });
        await new Promise<void>((r) => (signedIn = r));
        t.progress('searching', 'Thanks. Searching Amazon for tv again.');
        t.resolve({});
      },
    });
    const questions = seen('question');
    await agent.start();
    const turn = agent.sendText('tv');
    await vi.waitFor(() => expect(questions).toHaveLength(1));
    expect(player.played).toContain('http://b/audio/en/signin_needed.wav');
    expect(earcons.heard).toContain('confirm');
    agent.hush(); // Space pressed: quiet, but the sign-in wait goes on
    expect(cancelled).toEqual([]);
    signedIn();
    await turn;
    expect(questions).toEqual([expect.objectContaining({ kind: 'login_required' }), null]);
    expect(player.played).toContain('http://b/audio/en/progress_resumed.wav');
  });

  it('speaks progress in the session language from the pre-recorded lines', async () => {
    const api = fakeApi({
      prompts: vi.fn(async () => ({ progress_searching: { te: 'అమెజాన్‌లో వెతుకుతున్నాను.' } }) as never),
      understand: vi.fn(async () => ({
        ...withIntent('search', [{ name: 'search_product', params: { query: 'tv' } }]),
        lang: 'te' as const,
      })),
    });
    const { agent, player, seen } = setup(api, {
      search_product: (t) => {
        t.progress('searching', 'Searching Amazon for tv.');
        t.progress('reading_results', 'Reading 16 results.'); // no Telugu line in this backend: English
        t.resolve({});
      },
    });
    const progress = seen('progress');
    await agent.start();
    await agent.sendText('tv');
    expect(progress).toEqual([
      expect.objectContaining({
        stage: 'searching',
        command: 'search_product',
        text: 'అమెజాన్‌లో వెతుకుతున్నాను.',
        lang: 'te',
      }),
      expect.objectContaining({ stage: 'reading_results', text: 'Reading 16 results.', lang: 'en' }),
    ]);
    expect(player.played.slice(0, 2)).toEqual([
      'http://b/audio/te/progress_searching.wav',
      'speak:Reading 16 results.',
    ]);
  });

  it('holds progress back while a first prompt plays, then speaks only the newest', async () => {
    const api = fakeApi({
      prompts: vi.fn(async () => ({ progress_searching: { en: 'Searching Amazon.' } }) as never),
      understand: vi.fn(async () => ({
        ...withIntent('search', [{ name: 'search_product', params: { query: 'tv' } }]),
        play_first: 'lang_confirm' as const,
      })),
    });
    let promptDone!: () => void;
    const { agent, player } = setup(api, {
      search_product: async (t) => {
        t.progress('opening_site', 'Opening Amazon.');
        t.progress('searching', 'Searching Amazon for tv.');
        promptDone();
        await Promise.resolve();
        t.resolve({});
      },
    });
    vi.mocked(player.playUrl).mockImplementationOnce(
      (url) => new Promise((r) => ((promptDone = () => r()), player.played.push(url))),
    );
    await agent.start();
    await agent.sendText('tv');
    expect(player.played.slice(0, 2)).toEqual([
      'http://b/audio/en/lang_confirm.wav',
      'http://b/audio/en/progress_searching.wav',
    ]);
  });

  it('reports what the extension returned, or its error with the error earcon', async () => {
    const api = fakeApi({
      understand: vi.fn(async () =>
        withIntent('search', [{ name: 'search_product', params: { query: 'tv' } }]),
      ),
    });
    let fail = false;
    const { agent, earcons, seen } = setup(api, {
      search_product: (t) =>
        fail ? t.reject({ code: 'NAVIGATION_FAILED', message: 'No.' }) : t.resolve({ summary: 'Found 3.' }),
    });
    const ext = seen('extension');
    await agent.sendText('tv');
    fail = true;
    await agent.sendText('tv');
    expect(ext).toEqual([
      { results: [expect.objectContaining({ summary: 'Found 3.' })] },
      { error: { code: 'NAVIGATION_FAILED', reason: 'No.' } },
    ]);
    expect(earcons.heard.filter((e) => e === 'error')).toHaveLength(1);
  });

  it('says a line when nothing else is going on, and not over a turn', async () => {
    const api = fakeApi();
    const { agent } = setup(api);
    await agent.start();
    await agent.say('Please reload the page.');
    expect(api.speak).toHaveBeenCalledWith(
      expect.objectContaining({ text_en: 'Please reload the page.' }),
      expect.anything(),
    );
    const turn = agent.sendText('hi');
    await agent.say('Not now.');
    await turn;
    expect(api.speak).toHaveBeenCalledTimes(1);
    expect(agent.state).toBe('listening');
  });

  it('picks the pre-recorded line for each progress message', () => {
    expect(
      progressPrompt('search_product', { stage: 'searching', message: 'Searching Amazon for tv.' }),
    ).toBe('progress_searching');
    expect(progressPrompt('get_cart', { stage: 'opening_site', message: 'Opening your Amazon cart.' })).toBe(
      'progress_opening_cart',
    );
    expect(progressPrompt('add_to_cart', { stage: 'adding_to_cart', message: 'Still working on it.' })).toBe(
      'progress_still_working',
    );
    expect(progressPrompt('search_product', { stage: 'done', message: 'Done.' })).toBeUndefined();
  });

  it('sends extension errors to /api/respond so the backend can speak them', async () => {
    const api = fakeApi({
      understand: vi.fn(async () =>
        withIntent('search', [{ name: 'search_product', params: { query: 'tv' } }]),
      ),
    });
    const { agent } = setup(api, {
      search_product: (t) => t.reject({ code: 'CAPTCHA', message: 'Amazon is showing a check.' }),
    });
    await agent.sendText('tv');
    expect(api.respond).toHaveBeenCalledWith(
      expect.objectContaining({ extension_error: { code: 'CAPTCHA', reason: 'Amazon is showing a check.' } }),
      expect.anything(),
    );
  });

  it('sends a list of results for compare', async () => {
    const api = fakeApi({
      understand: vi.fn(async () =>
        withIntent('compare', [
          { name: 'get_product_details', params: { asin: 'B0AAAAAAAA' } },
          { name: 'get_product_details', params: { asin: 'B0BBBBBBBB' } },
        ]),
      ),
    });
    const { agent, started } = setup(api, { get_product_details: (t) => t.resolve({}) });
    await agent.sendText('compare the first two');
    expect(started).toHaveLength(2);
    const body = vi.mocked(api.respond).mock.calls[0]![0];
    expect(Array.isArray(body.extension_result)).toBe(true);
  });

  it('plays the fixed prompt first, then a ready reply, without calling /api/respond', async () => {
    const api = fakeApi({
      understand: vi.fn(async () =>
        understood({ play_first: 'lang_confirm', lang: 'te', reply: reply(chunk('hi')) }),
      ),
    });
    const { agent, player } = setup(api);
    await agent.sendText('telugu');
    expect(player.played).toEqual(['http://b/audio/te/lang_confirm.wav', 'https://s3/hi.wav']);
    expect(api.respond).not.toHaveBeenCalled();
    expect(agent.lang).toBe('te');
  });

  it('falls back to browser speech when a chunk has no audio or fails to play', async () => {
    const api = fakeApi({
      understand: vi.fn(async () =>
        understood({ reply: reply(chunk('a', { audio_url: null }), chunk('b')) }),
      ),
    });
    const { agent, player } = setup(api);
    vi.mocked(player.playUrl).mockRejectedValueOnce(new Error('404'));
    await agent.sendText('x');
    expect(player.played).toEqual(['speak:a', 'speak:b']);
  });

  it('when quiet, says nothing and asks for no audio, but still shows every line', async () => {
    const api = fakeApi({
      understand: vi.fn(async () =>
        withIntent('search', [{ name: 'search_product', params: { query: 'phone' } }]),
      ),
      respond: vi.fn(async () => reply(chunk('one', { audio_url: null, audio_pending: true }), chunk('two'))),
    });
    const { agent, player, seen } = setup(api, {
      search_product: (t) => t.resolve({ data: { items: [] } as never }),
    });
    const captions = seen('caption');
    agent.quiet = true;
    await agent.sendText('phones');
    await agent.say('Hello');

    expect(player.played).toEqual([]);
    expect(api.tts).not.toHaveBeenCalled();
    expect(api.understand).toHaveBeenCalledWith(expect.objectContaining({ tts: 'none' }), expect.anything());
    expect(api.respond).toHaveBeenCalledWith(expect.objectContaining({ tts: 'none' }), expect.anything());
    expect(api.speak).toHaveBeenCalledWith(expect.objectContaining({ tts: 'none' }), expect.anything());
    expect(captions.map((c) => c.text)).toEqual(['phones', 'one', 'two', 'Hello']);
  });

  it('a new request cancels the one in flight', async () => {
    let first = true;
    const api = fakeApi({
      understand: vi.fn(async () => {
        if (first)
          return (
            (first = false),
            withIntent('search', [{ name: 'search_product', params: { query: 'tv' } }])
          );
        return understood({ reply: reply(chunk('second')) });
      }),
    });
    const { agent, cancelled, player } = setup(api, { search_product: () => {} }); // never finishes
    const one = agent.sendText('tv');
    await vi.waitFor(() => expect(agent.state).toBe('working'));
    await agent.sendText('stop that, something else');
    await one;
    expect(cancelled).toEqual(['search_product']);
    expect(api.respond).not.toHaveBeenCalled();
    expect(player.played).toEqual(['https://s3/second.wav']);
  });

  it('speaks a fallback line when the backend is unreachable', async () => {
    const api = fakeApi({
      understand: vi.fn(async () => {
        throw new BackendError(0, 'offline');
      }),
    });
    const { agent, player } = setup(api);
    await agent.sendText('x');
    expect(player.played[0]).toMatch(/^speak:I cannot reach the Saarathi server/);
    expect(agent.state).toBe('listening');
  });

  it('opens a new session once when the backend forgot ours', async () => {
    const understand = vi
      .fn()
      .mockRejectedValueOnce(new BackendError(400, 'unknown session_id: call POST /api/session first'))
      .mockResolvedValueOnce(understood({ reply: reply(chunk('ok')) }));
    const api = fakeApi({ understand });
    const { agent, player } = setup(api);
    await agent.sendText('x');
    expect(api.createSession).toHaveBeenCalledTimes(2);
    expect(player.played).toEqual(['https://s3/ok.wav']);
  });

  it('applies a spoken speed change', async () => {
    const api = fakeApi({
      understand: vi.fn(async () => understood({ local_action: 'set_speed', speed: 1.15, reply: reply() })),
    });
    const { agent, player } = setup(api);
    const rates: number[] = [];
    agent.on('rate', (r) => rates.push(r));
    await agent.sendText('faster');
    expect(player.rate).toBe(1.15);
    expect(rates).toEqual([1.15]);
  });

  it('repeats the last answer from cached audio, without calling the backend again', async () => {
    const api = fakeApi({
      understand: vi.fn(async () =>
        understood({ reply: reply(chunk('a'), chunk('b', { audio_url: null, audio_pending: true })) }),
      ),
    });
    const { agent, player } = setup(api);
    await agent.sendText('x');
    await agent.repeat();
    expect(player.played).toEqual([
      'https://s3/a.wav',
      'https://s3/tts-b.wav',
      'https://s3/a.wav',
      'https://s3/tts-b.wav',
    ]);
    expect(api.tts).toHaveBeenCalledTimes(1);
    expect(api.understand).toHaveBeenCalledTimes(1);
  });

  it('tells the page each caption’s language and place in the reply', async () => {
    const api = fakeApi({
      understand: vi.fn(async () =>
        understood({ lang: 'te', reply: reply(chunk('ఒకటి', { tts_lang: 'te' }), chunk('two')) }),
      ),
    });
    const { agent } = setup(api);
    const captions: unknown[] = [];
    agent.on('caption', (c) => captions.push(c));
    await agent.sendText('x');
    expect(captions).toEqual([
      { who: 'user', text: 'x', lang: 'en' },
      { who: 'saarathi', text: 'ఒకటి', textEn: 'ఒకటి', lang: 'te', index: 1, total: 2 },
      { who: 'saarathi', text: 'two', textEn: 'two', lang: 'en', index: 2, total: 2 },
    ]);
  });

  it('hands the whole understanding to the page before acting on it', async () => {
    const u = withIntent('help', []);
    const api = fakeApi({ understand: vi.fn(async () => u) });
    const { agent } = setup(api);
    const seen: UnderstandResponse[] = [];
    agent.on('understood', (x) => seen.push(x));
    await agent.sendText('help');
    expect(seen).toEqual([u]);
  });

  it('sends the chosen language and voice with every request', async () => {
    const api = fakeApi({
      understand: vi.fn(async () => withIntent('get_cart', [{ name: 'get_cart', params: {} }])),
      respond: vi.fn(async () => reply(chunk('x', { audio_url: null, audio_pending: true }))),
    });
    const { agent } = setup(api, { get_cart: (t) => t.resolve({}) });
    agent.language = 'te';
    agent.voice = 'male';
    await agent.sendText('my cart');
    expect(api.understand).toHaveBeenCalledWith(expect.objectContaining({ lang: 'te' }), expect.anything());
    expect(api.respond).toHaveBeenCalledWith(expect.objectContaining({ gender: 'male' }), expect.anything());
    expect(api.tts).toHaveBeenCalledWith(expect.objectContaining({ gender: 'male' }), expect.anything());
  });

  it('marks a spoken turn with earcons: mic closed, then done', async () => {
    const api = fakeApi({ understand: vi.fn(async () => understood({ reply: reply(chunk('ok')) })) });
    const { agent, earcons } = setup(api);
    await agent.sendAudio(new Blob(['RIFF']));
    expect(earcons.heard).toEqual(['mic closed', 'done']);
    await agent.sendText('typed');
    expect(earcons.heard).toEqual(['mic closed', 'done', 'done']);
  });

  it('plays the confirm earcon when the backend asks before adding to the cart', async () => {
    const api = fakeApi({
      understand: vi.fn(async () => ({ ...withIntent('add_to_cart', []), reply: reply(chunk('Add it?')) })),
    });
    const { agent, earcons } = setup(api);
    await agent.sendText('add the second one');
    expect(earcons.heard).toEqual(['confirm', 'done']);
  });

  it('ticks softly while a turn waits more than 1.5 s, and stops when it ends', async () => {
    vi.useFakeTimers();
    try {
      let answer!: (u: UnderstandResponse) => void;
      const api = fakeApi({ understand: vi.fn(() => new Promise<UnderstandResponse>((r) => (answer = r))) });
      const { agent, earcons } = setup(api);
      const turn = agent.sendText('slow');
      await vi.advanceTimersByTimeAsync(1400);
      expect(earcons.heard).toEqual([]);
      await vi.advanceTimersByTimeAsync(1300); // 1.5 s, then 2.7 s
      expect(earcons.heard).toEqual(['thinking', 'thinking']);
      answer(understood({ reply: reply() }));
      await turn;
      await vi.advanceTimersByTimeAsync(5000);
      expect(earcons.heard).toEqual(['thinking', 'thinking']);
    } finally {
      vi.useRealTimers();
    }
  });

  it('reports an unreachable backend as an error, after showing the line it speaks', async () => {
    const api = fakeApi({
      understand: vi.fn(async () => {
        throw new BackendError(0, 'offline');
      }),
    });
    const { agent, earcons } = setup(api);
    const events: string[] = [];
    agent.on('caption', (c) => events.push(`caption:${c.text.slice(0, 13)}`));
    agent.on('error', (e) => events.push(`error:${e.kind}`));
    await agent.sendText('x');
    expect(events).toEqual(['caption:x', 'caption:I cannot reac', 'error:offline']);
    expect(earcons.heard).toEqual(['error']);
  });

  it('greets once, in the chosen language only, without the dormant line, for push to talk', async () => {
    const api = fakeApi({
      prompts: vi.fn(async () => ({ greeting: { te: 'నమస్కారం', hi: 'नमस्ते', en: 'Hello' } }) as never),
    });
    const player = fakePlayer();
    const x = fakeExtension({});
    const agent = createVoiceAgent({
      api,
      extension: x.ext,
      player,
      greetingCycles: 1,
      greetingGapMs: 0,
      dormant: false,
    });
    const greeting: boolean[] = [];
    agent.on('greeting', (g) => greeting.push(g));
    await agent.start();
    await vi.waitFor(() => expect(greeting).toEqual([true, false]));
    expect(player.played).toEqual([
      'http://b/audio/te/greeting.wav',
      'http://b/audio/te/press_space.wav',
      'http://b/audio/hi/greeting.wav',
      'http://b/audio/hi/press_space.wav',
      'http://b/audio/en/greeting.wav',
      'http://b/audio/en/press_space.wav',
    ]);

    const forced = createVoiceAgent({
      api,
      extension: x.ext,
      player: fakePlayer(),
      greetingGapMs: 0,
      dormant: false,
    });
    forced.language = 'hi';
    const played: string[] = [];
    forced.on('caption', (c) => played.push(c.lang ?? ''));
    await forced.start();
    await vi.waitFor(() => expect(played).toEqual(['hi']));
  });

  it('opens with the shopping-mode choice and says it expects one, until told otherwise', async () => {
    const api = fakeApi();
    const player = fakePlayer();
    const x = fakeExtension({});
    const agent = createVoiceAgent({
      api,
      extension: x.ext,
      player,
      greetingCycles: 1,
      greetingGapMs: 0,
      dormant: false,
    });
    agent.greetingKey = 'choose_modes';
    agent.expect = 'modes';
    const greeting: boolean[] = [];
    agent.on('greeting', (g) => greeting.push(g));
    await agent.start();
    await vi.waitFor(() => expect(greeting).toEqual([true, false]));
    expect(player.played).toEqual([
      'http://b/audio/te/choose_modes.wav',
      'http://b/audio/te/press_space.wav',
      'http://b/audio/hi/choose_modes.wav',
      'http://b/audio/hi/press_space.wav',
      'http://b/audio/en/choose_modes.wav',
      'http://b/audio/en/press_space.wav',
    ]);
    await agent.sendText('one and three');
    expect(api.understand).toHaveBeenLastCalledWith(
      expect.objectContaining({ expect: 'modes' }),
      expect.anything(),
    );
    agent.expect = undefined;
    await agent.sendText('phones');
    expect(api.understand).toHaveBeenLastCalledWith(
      expect.objectContaining({ expect: undefined }),
      expect.anything(),
    );
  });

  it('speaks with the browser voice when the audio is very late, if it has one for the language', async () => {
    const api = fakeApi({
      understand: vi.fn(async () =>
        understood({ reply: reply(chunk('slow', { audio_url: null, audio_pending: true }), chunk('fast')) }),
      ),
      tts: vi.fn(() => new Promise<{ audio_url: string }>(() => {})), // the sandbox never answers
    });
    const { agent, player } = setup(api, {}, 20);
    vi.mocked(player.canSpeak).mockReturnValue(true);
    await agent.sendText('x');
    expect(player.played).toEqual(['speak:slow', 'https://s3/fast.wav']);
  });

  it('keeps waiting for the audio when the browser has no voice for the language', async () => {
    let answer!: (r: { audio_url: string }) => void;
    const api = fakeApi({
      understand: vi.fn(async () =>
        understood({ reply: reply(chunk('te', { audio_url: null, audio_pending: true })) }),
      ),
      tts: vi.fn(() => new Promise<{ audio_url: string }>((r) => (answer = r))),
    });
    const { agent, player } = setup(api, {}, 20);
    const done = agent.sendText('x');
    await new Promise((r) => setTimeout(r, 60));
    answer({ audio_url: 'https://s3/late.wav' });
    await done;
    expect(player.played).toEqual(['https://s3/late.wav']);
  });

  it('ends the session after a goodbye; the next request opens a new one', async () => {
    const api = fakeApi({
      understand: vi
        .fn()
        .mockResolvedValueOnce(understood({ local_action: 'end', play_first: 'goodbye', reply: reply() }))
        .mockResolvedValue(understood({ reply: reply(chunk('hi')) })),
    });
    const { agent, player, seen } = setup(api);
    const ended = seen('ended');
    await agent.start();
    await agent.sendText('thank you');
    expect(player.played).toEqual(['http://b/audio/en/goodbye.wav']);
    expect(ended).toEqual([null]);
    expect(agent.state).toBe('off');
    await agent.sendText('phones');
    expect(api.createSession).toHaveBeenCalledTimes(2);
  });
});
