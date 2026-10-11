import { afterEach, describe, expect, it, vi } from 'vitest';
import { createPlayer } from './player';

/** Just enough of HTMLAudioElement and speechSynthesis to replay what Chrome does with a missing file. */
function fakeBrowser() {
  let rejectPlay!: (e: Error) => void;
  const audio = {
    onended: null as (() => void) | null,
    onerror: null as (() => void) | null,
    src: '',
    playbackRate: 1,
    preload: '',
    pause: () => {},
    load: () => {},
    removeAttribute: () => {},
    play: () => new Promise<void>((_, rej) => (rejectPlay = rej)),
  };
  const utterances: { onend: (() => void) | null; onerror: (() => void) | null }[] = [];
  vi.stubGlobal('Audio', function () {
    return audio;
  });
  vi.stubGlobal('SpeechSynthesisUtterance', function () {
    const u = { onend: null, onerror: null };
    utterances.push(u);
    return u;
  });
  vi.stubGlobal('speechSynthesis', { speak: () => {}, cancel: () => {}, getVoices: () => [] });
  return { audio, utterances, rejectPlay: (e: Error) => rejectPlay(e) };
}

afterEach(() => vi.unstubAllGlobals());

describe('player', () => {
  it('a late play() rejection from a missing file does not cancel the speech that replaced it', async () => {
    const b = fakeBrowser();
    const player = createPlayer();
    const ctl = new AbortController();
    // A prompt's WAV is missing: the error event comes first, so the caller falls back to browser speech…
    const clip = player.playUrl('http://b/audio/te/greeting.wav', ctl.signal).catch(() => 'failed');
    b.audio.onerror!();
    expect(await clip).toBe('failed');
    let spoken = false;
    const speech = player.speak('నమస్కారం', 'te', ctl.signal).then(() => (spoken = true));
    // …and only then does the rejected play() arrive.
    b.rejectPlay(new Error('NotSupportedError'));
    await Promise.resolve();
    // Speech can still end, by itself or when stopped.
    ctl.abort();
    await speech;
    expect(spoken).toBe(true);
  });

  it('settles a clip when it ends, or when stopped', async () => {
    const b = fakeBrowser();
    const player = createPlayer();
    const one = player.playUrl('http://b/one.wav');
    b.audio.onended!();
    await expect(one).resolves.toBeUndefined();
    const two = player.playUrl('http://b/two.wav');
    player.stop();
    await expect(two).resolves.toBeUndefined();
    expect(player.playing).toBe(false);
  });
});
