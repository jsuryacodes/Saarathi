/**
 * Short non-speech sounds, so a blind user always knows the state without waiting for words:
 * ready (rising), heard (one blip), working (soft tick, repeated), error (low falling).
 */
export type Earcon = 'ready' | 'heard' | 'working' | 'error';

export interface Earcons {
  play(e: Earcon): void;
  /** Ticks every `everyMs` until the returned function is called. */
  loop(e: Earcon, everyMs: number): () => void;
  enabled: boolean;
}

const NOTES: Record<Earcon, [freq: number, startS: number, lenS: number][]> = {
  ready: [
    [660, 0, 0.09],
    [880, 0.1, 0.12],
  ],
  heard: [[990, 0, 0.07]],
  working: [[520, 0, 0.05]],
  error: [
    [330, 0, 0.14],
    [220, 0.15, 0.2],
  ],
};

export function createEarcons(volume = 0.12): Earcons {
  let ctx: AudioContext | undefined;
  const api: Earcons = {
    enabled: true,
    play(e) {
      if (!api.enabled || typeof AudioContext === 'undefined') return;
      ctx ??= new AudioContext();
      void ctx.resume();
      const t0 = ctx.currentTime + 0.01;
      for (const [freq, start, len] of NOTES[e]) {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.value = freq;
        gain.gain.setValueAtTime(0, t0 + start);
        gain.gain.linearRampToValueAtTime(volume, t0 + start + 0.01);
        gain.gain.exponentialRampToValueAtTime(0.0001, t0 + start + len);
        osc.connect(gain).connect(ctx.destination);
        osc.start(t0 + start);
        osc.stop(t0 + start + len + 0.02);
      }
    },
    loop(e, everyMs) {
      const id = setInterval(() => api.play(e), everyMs);
      return () => clearInterval(id);
    },
  };
  return api;
}
