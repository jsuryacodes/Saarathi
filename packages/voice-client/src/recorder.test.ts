import { describe, expect, it, vi } from 'vitest';
import type { SaarathiClient } from '@saarathi/extension-client';
import { createVoiceAgent } from './agent';
import type { BackendApi } from './api';
import type { Listener } from './listener';
import type { Player } from './player';
import { micProblem, type Recorder } from './recorder';

const named = (name: string) => Object.assign(new Error(name), { name });

describe('micProblem', () => {
  it.each([
    ['NotAllowedError', /blocked/],
    ['NotFoundError', /cannot find a microphone/],
    ['NotReadableError', /busy in another app/],
    ['VadAssetsError', /Control and Space/],
  ])('%s → a spoken explanation', (name, said) => expect(micProblem(named(name))).toMatch(said));
});

describe('push to talk', () => {
  const wav = new Blob(['RIFF'], { type: 'audio/wav' });

  function setup(recorded: Blob | undefined, handsFree = true) {
    let recording = false;
    const recorder: Recorder = {
      get recording() {
        return recording;
      },
      start: vi.fn(async () => void (recording = true)),
      stop: vi.fn(async () => ((recording = false), recorded)),
    };
    const mic: Listener = {
      listening: true,
      start: vi.fn(async () => {}),
      pause: vi.fn(async () => {}),
      setStrict: vi.fn(),
      destroy: vi.fn(async () => {}),
    };
    const player = {
      rate: 1,
      playing: false,
      playUrl: vi.fn(async () => {}),
      speak: vi.fn(async () => {}),
      canSpeak: () => false,
      stop: vi.fn(),
    } as Player;
    const api = {
      baseUrl: 'http://b',
      createSession: async () => ({ session_id: 's1', lang: 'en' as const, lang_locked: false }),
      prompts: async () => ({}) as never,
      understand: vi.fn(async () => ({
        session_id: 's1',
        lang: 'en',
        lang_locked: false,
        lang_changed: false,
        transcripts: {},
        understanding: null,
        commands: [],
        reply: null,
        local_action: null,
        speed: null,
        play_first: 'didnt_catch',
        log: [],
      })),
      promptAudioUrl: () => 'http://b/a.wav',
    } as unknown as BackendApi;
    const extension = { isInstalled: async () => true, info: undefined } as unknown as SaarathiClient;
    const listener = vi.fn(() => mic);
    const agent = createVoiceAgent({
      api,
      extension,
      player,
      listener,
      recorder: () => recorder,
      greeting: false,
      handsFree,
    });
    return { agent, api, mic, recorder, player, listener };
  }

  it('first press records (pausing hands-free listening), second press sends the clip', async () => {
    const { agent, api, mic, recorder } = setup(wav);
    await agent.start();
    const states: boolean[] = [];
    agent.on('recording', (on) => states.push(on));
    await agent.pushToTalk();
    expect(recorder.start).toHaveBeenCalled();
    expect(mic.pause).toHaveBeenCalled();
    await agent.pushToTalk();
    expect(states).toEqual([true, false]);
    expect(vi.mocked(api.understand).mock.calls[0]![0]).toMatchObject({ audio: wav });
    expect(mic.start).toHaveBeenCalledTimes(2); // once at start(), once to resume after recording
  });

  it('sends nothing for a clip too short to be speech', async () => {
    const { agent, api } = setup(undefined);
    await agent.start();
    await agent.pushToTalk();
    await agent.pushToTalk();
    expect(api.understand).not.toHaveBeenCalled();
  });

  it('speaks the reason when the microphone is blocked', async () => {
    const { agent, recorder, player } = setup(wav);
    vi.mocked(recorder.start).mockRejectedValueOnce(named('NotAllowedError'));
    await agent.start();
    await agent.pushToTalk();
    expect(player.speak).toHaveBeenCalledWith(expect.stringMatching(/microphone is blocked/), 'en');
  });

  it('keeps the microphone closed unless hands-free listening is on', async () => {
    const { agent, listener, recorder } = setup(wav, false);
    await agent.start();
    expect(listener).not.toHaveBeenCalled();
    expect(recorder.start).not.toHaveBeenCalled();
    await agent.setHandsFree(true);
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('hold to talk: records from startTalking to stopTalking, then sends', async () => {
    const { agent, api } = setup(wav, false);
    await agent.start();
    await agent.startTalking();
    expect(agent.recording).toBe(true);
    await agent.startTalking(); // key repeat while held: ignored
    await agent.stopTalking();
    expect(agent.recording).toBe(false);
    expect(api.understand).toHaveBeenCalledTimes(1);
  });

  it('a goodbye ends the session; the next start opens a new one', async () => {
    const { agent, api } = setup(wav, false);
    vi.mocked(api.understand).mockResolvedValueOnce({
      session_id: 's1',
      lang: 'te',
      lang_locked: true,
      lang_changed: false,
      transcripts: {},
      understanding: null,
      commands: [],
      reply: null,
      local_action: 'end',
      speed: null,
      play_first: 'goodbye',
      log: [],
    });
    const createSession = vi.spyOn(api, 'createSession');
    await agent.start();
    let ended = false;
    agent.on('ended', () => (ended = true));
    await agent.sendText('ధన్యవాదాలు');
    expect(ended).toBe(true);
    expect(agent.state).toBe('off');
    await agent.start();
    expect(createSession).toHaveBeenCalledTimes(2);
  });
});
