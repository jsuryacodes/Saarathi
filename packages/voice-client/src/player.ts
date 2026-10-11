import type { Lang } from './api';

const SPEECH_LANG: Record<Lang, string> = { te: 'te-IN', hi: 'hi-IN', en: 'en-IN' };

/** Plays one thing at a time. Every promise settles: on end, on stop() and on abort. */
export interface Player {
  /** Playback speed, 0.75–1.5. Applies to the next clip and to the one playing now. */
  rate: number;
  /** Resolves when the clip ends or is stopped; rejects if it can't be loaded or played. */
  playUrl(url: string, signal?: AbortSignal): Promise<void>;
  /** Browser speech, for chunks whose TTS failed or for when the backend is down. */
  speak(text: string, lang: Lang, signal?: AbortSignal): Promise<void>;
  /** True when the browser has a voice for this language (most have English; Telugu is often missing). */
  canSpeak(lang: Lang): boolean;
  stop(): void;
  readonly playing: boolean;
}

export function createPlayer(): Player {
  const audio = new Audio();
  audio.preload = 'auto';
  let rate = 1;
  let settle: (() => void) | undefined;

  const finish = () => {
    const s = settle;
    settle = undefined;
    s?.();
  };

  function stop() {
    audio.pause();
    audio.removeAttribute('src');
    audio.load();
    if (typeof speechSynthesis !== 'undefined') speechSynthesis.cancel();
    finish();
  }

  function playUrl(url: string, signal?: AbortSignal): Promise<void> {
    stop();
    if (signal?.aborted) return Promise.resolve();
    return new Promise<void>((resolve, reject) => {
      const cleanup = () => {
        audio.onended = audio.onerror = null;
        signal?.removeEventListener('abort', stop);
      };
      const mine = () => (cleanup(), resolve());
      settle = mine;
      // A failed clip reports twice (the error event and the rejected play()). Only fail while this clip is still
      // the current one: a late report must not cancel whatever plays next (the browser-speech fallback).
      const fail = (e: Error) => {
        if (settle !== mine) return;
        settle = undefined;
        cleanup();
        reject(e);
      };
      audio.onended = finish;
      audio.onerror = () => fail(new Error(`Could not play ${url}`));
      signal?.addEventListener('abort', stop, { once: true });
      audio.src = url;
      audio.playbackRate = rate;
      audio.play().catch(fail);
    });
  }

  const voiceFor = (lang: Lang) =>
    typeof speechSynthesis === 'undefined'
      ? undefined
      : speechSynthesis.getVoices().find((v) => v.lang.replace('_', '-').startsWith(SPEECH_LANG[lang]));

  function speak(text: string, lang: Lang, signal?: AbortSignal): Promise<void> {
    stop();
    if (signal?.aborted || typeof speechSynthesis === 'undefined' || !text.trim()) return Promise.resolve();
    return new Promise<void>((resolve) => {
      const u = new SpeechSynthesisUtterance(text);
      u.lang = SPEECH_LANG[lang];
      const voice = voiceFor(lang);
      if (voice) u.voice = voice;
      u.rate = rate;
      const done = () => (signal?.removeEventListener('abort', stop), resolve());
      settle = done;
      u.onend = u.onerror = finish;
      signal?.addEventListener('abort', stop, { once: true });
      speechSynthesis.speak(u);
    });
  }

  return {
    get rate() {
      return rate;
    },
    set rate(r: number) {
      rate = Math.min(1.5, Math.max(0.75, r));
      audio.playbackRate = rate;
    },
    get playing() {
      return settle !== undefined;
    },
    playUrl,
    speak,
    canSpeak: (lang) => voiceFor(lang) !== undefined,
    stop,
  };
}
