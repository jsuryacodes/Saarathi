/**
 * Short non-speech sounds, so a blind user always knows the state without waiting for words (apps/web/DESIGN.md
 * "Sound"). Web Audio oscillators, no files; each under 200 ms. One volume for all of them.
 */
export type Earcon = 'mic open' | 'mic closed' | 'thinking' | 'done' | 'error' | 'confirm';

export interface Earcons {
  play(e: Earcon): void;
  /** 0–1. 0 is silent. */
  volume: number;
  /** Off switch (apps/voice's "sounds" setting), separate from the volume. */
  enabled: boolean;
}

// [frequency Hz, start s, length s, wave, relative gain]
type Note = [number, number, number, OscillatorType, number?];
export const EARCONS: Record<Earcon, Note[]> = {
  'mic open': [
    [587.33, 0, 0.07, 'sine'],
    [880, 0.08, 0.1, 'sine'],
  ],
  'mic closed': [
    [880, 0, 0.07, 'sine'],
    [587.33, 0.08, 0.1, 'sine'],
  ],
  thinking: [[440, 0, 0.045, 'triangle', 0.5]],
  done: [
    [1046.5, 0, 0.16, 'sine', 0.6],
    [1567.98, 0, 0.16, 'sine', 0.35],
  ],
  error: [
    [311.13, 0, 0.08, 'triangle'],
    [233.08, 0.09, 0.1, 'triangle'],
  ],
  confirm: [
    [659.25, 0, 0.045, 'sine'],
    [659.25, 0.065, 0.045, 'sine'],
    [987.77, 0.13, 0.06, 'sine'],
  ],
};

export function createEarcons(volume = 0.6): Earcons {
  let ctx: AudioContext | undefined;
  const api: Earcons = {
    volume,
    enabled: true,
    play(e) {
      if (!api.enabled || api.volume <= 0 || typeof AudioContext === 'undefined') return;
      ctx ??= new AudioContext();
      void ctx.resume();
      const t0 = ctx.currentTime + 0.01;
      for (const [freq, start, len, type, gain = 1] of EARCONS[e]) {
        const osc = ctx.createOscillator();
        const g = ctx.createGain();
        osc.type = type;
        osc.frequency.value = freq;
        g.gain.setValueAtTime(0, t0 + start);
        g.gain.linearRampToValueAtTime(0.25 * api.volume * gain, t0 + start + 0.005);
        g.gain.exponentialRampToValueAtTime(0.0001, t0 + start + len);
        osc.connect(g).connect(ctx.destination);
        osc.start(t0 + start);
        osc.stop(t0 + start + len + 0.02);
      }
    },
  };
  return api;
}
