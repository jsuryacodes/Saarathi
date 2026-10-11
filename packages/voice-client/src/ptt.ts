import { encodeWav16, MAX_CLIP_SECONDS, resample } from './wav';

/**
 * Push to talk: the microphone opens once (on Start: Chrome asks for permission then) and stays open, so holding
 * Space records from the first syllable. An AudioWorklet taps the raw samples; only the held stretch is kept, and
 * it becomes a 16 kHz WAV for /api/understand.
 */
export interface PushToTalk {
  /** Asks for the microphone (needs a user gesture the first time) and keeps it open. */
  open(): Promise<void>;
  readonly ready: boolean;
  begin(): void;
  /** Stops recording. The clip as a 16 kHz WAV, or null when it was too short to be speech. */
  end(): Blob | null;
  cancel(): void;
  /** Releases the microphone (the browser's mic indicator goes off). */
  close(): Promise<void>;
}

export interface PushToTalkOptions {
  /** Input level, 0–1, about 30 times a second while recording (0 when it stops): drives the level meter. */
  onLevel?(level: number): void;
  /** The clip reached MAX_CLIP_SECONDS: end() it now. */
  onLimit?(): void;
  /** Shorter clips are taps, not speech. Default 0.3 s. */
  minSeconds?: number;
}

// Posts every 128-sample render quantum to the main thread. Its output stays silent.
const TAP = `registerProcessor('saarathi-tap', class extends AudioWorkletProcessor {
  process(inputs) { const c = inputs[0] && inputs[0][0]; if (c) this.port.postMessage(c.slice(0)); return true; }
});`;

export function createPushToTalk(opts: PushToTalkOptions = {}): PushToTalk {
  let ctx: AudioContext | undefined;
  let stream: MediaStream | undefined;
  let opening: Promise<void> | undefined;
  let frames: Float32Array[] = [];
  let samples = 0;
  let recording = false;
  let peak = 0;
  let quanta = 0;

  function onFrame(f: Float32Array) {
    if (!recording || !ctx) return;
    frames.push(f);
    samples += f.length;
    peak = Math.max(peak, Math.sqrt(f.reduce((s, v) => s + v * v, 0) / f.length));
    if (++quanta % 12 === 0) {
      opts.onLevel?.(Math.min(1, peak * 6));
      peak = 0;
    }
    if (samples >= MAX_CLIP_SECONDS * ctx.sampleRate) opts.onLimit?.();
  }

  async function open() {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    });
    ctx = new AudioContext();
    const url = URL.createObjectURL(new Blob([TAP], { type: 'text/javascript' }));
    await ctx.audioWorklet.addModule(url);
    URL.revokeObjectURL(url);
    const tap = new AudioWorkletNode(ctx, 'saarathi-tap');
    tap.port.onmessage = (e: MessageEvent<Float32Array>) => onFrame(e.data);
    // Connected through to the speakers so Chrome keeps pulling it; the tap writes nothing, so nothing is heard.
    ctx.createMediaStreamSource(stream).connect(tap).connect(ctx.destination);
  }

  function stop() {
    recording = false;
    opts.onLevel?.(0);
  }

  return {
    get ready() {
      return !!ctx;
    },
    open() {
      if (ctx) return Promise.resolve();
      return (opening ??= open().catch((e: unknown) => {
        opening = undefined;
        stream?.getTracks().forEach((t) => t.stop());
        throw e;
      }));
    },
    begin() {
      if (!ctx) return;
      void ctx.resume();
      frames = [];
      samples = 0;
      quanta = 0;
      recording = true;
    },
    end() {
      stop();
      if (!ctx || samples < (opts.minSeconds ?? 0.3) * ctx.sampleRate) return null;
      const all = new Float32Array(samples);
      let at = 0;
      for (const f of frames) {
        all.set(f, at);
        at += f.length;
      }
      frames = [];
      return encodeWav16(resample(all, ctx.sampleRate));
    },
    cancel() {
      stop();
      frames = [];
    },
    async close() {
      stop();
      stream?.getTracks().forEach((t) => t.stop());
      await ctx?.close();
      ctx = undefined;
      opening = undefined;
    },
  };
}
