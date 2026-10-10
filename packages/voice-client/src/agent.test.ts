import { describe, expect, it, vi } from 'vitest';
import type { NeedsUserPayload, SaarathiClient, TaskResultPayload } from '@saarathi/extension-client';
import { createVoiceAgent } from './agent';
import { BackendError, type BackendApi, type Chunk, type Reply, type UnderstandResponse } from './api';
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
  resolve(r: Partial<TaskResultPayload>): void;
  reject(e: { code: string; message: string }): void;
}) => void;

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
      queueMicrotask(() =>
        script[name]?.({
          needsUser: (q) => handlers.needs_user?.forEach((h) => h({ requestId: 'r1', prompt: '?', ...q })),
          resolve: (r) => resolve({ status: 'ok', intent: name, summary: '', data: {}, ...r }),
          reject: (e) => reject(Object.assign(new Error(e.message), { code: e.code })),
        }),
      );
      return {
        id: `t${started.length}`,
        done,
        on: (ev: string, cb: (e: unknown) => void) => ((handlers[ev] ??= []).push(cb), () => {}),
        respond: (_id: string, a: unknown) => void responses.push(a),
        cancel: () => {
          cancelled.push(name);
          reject(Object.assign(new Error('Stopped.'), { code: 'CANCELLED' }));
        },
      };
    },
  };
  return { ext: ext as unknown as SaarathiClient, started, responses, cancelled };
}

const setup = (api: BackendApi, script: Record<string, Script> = {}, audioWaitMs?: number) => {
  const player = fakePlayer();
  const x = fakeExtension(script);
  const agent = createVoiceAgent({ api, extension: x.ext, player, greeting: false, audioWaitMs });
  return { agent, player, ...x };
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

  it('declines a cart question for any other product', async () => {
    const api = fakeApi({
      understand: vi.fn(async () =>
        withIntent('confirm', [{ name: 'add_to_cart', params: { asin: 'B0AAAAAAAA' } }]),
      ),
    });
    const { agent, responses } = setup(api, {
      add_to_cart: (t) => {
        t.needsUser({ kind: 'confirm_action', details: { asin: 'B0BBBBBBBB' } });
        t.resolve({});
      },
    });
    await agent.sendText('yes');
    expect(responses).toEqual([{ confirmed: false }]);
  });

  it('declines a cart question that was not released by a spoken yes', async () => {
    const api = fakeApi({
      understand: vi.fn(async () =>
        withIntent('search', [{ name: 'add_to_cart', params: { asin: 'B0AAAAAAAA' } }]),
      ),
    });
    const { agent, responses } = setup(api, {
      add_to_cart: (t) => {
        t.needsUser({ kind: 'confirm_action', details: { asin: 'B0AAAAAAAA' } });
        t.resolve({});
      },
    });
    await agent.sendText('add it');
    expect(responses).toEqual([{ confirmed: false }]);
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
});
