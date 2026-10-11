import { MicVAD } from '@ricky0123/vad-web';
import { encodeWav16, SAMPLE_RATE } from './wav';

/** Microphone + voice activity detection: hands-free, no button to hold. */
export interface Listener {
  /** Asks for the microphone (needs a user gesture the first time) and starts listening. */
  start(): Promise<void>;
  /** Stops listening and releases the microphone (the browser's mic indicator goes off). */
  pause(): Promise<void>;
  readonly listening: boolean;
  /**
   * While Saarathi is talking, require clearer and longer speech before treating it as the user interrupting.
   * Echo cancellation removes most of our own voice; this catches the rest.
   */
  setStrict(strict: boolean): void;
  destroy(): Promise<void>;
}

export interface ListenerEvents {
  /** Confirmed speech (not a click or a cough): the user is talking. Used for barge-in. */
  onSpeechStart(): void;
  /** One utterance as a 16 kHz mono 16-bit WAV, ready for /api/understand. */
  onSpeech(wav: Blob, seconds: number): void;
  onMisfire?(): void;
  onError?(e: Error): void;
  /** Input level, 0–1, about 30 times a second while speech is being captured (0 when it ends): a level meter. */
  onLevel?(level: number): void;
}

export interface VadListenerOptions extends ListenerEvents {
  /**
   * Folder (URL, ending in /) holding silero_vad_v5.onnx, vad.worklet.bundle.min.js and the onnxruntime-web
   * wasm files. `voiceAssets()` from '@saarathi/voice-client/vite' serves them at /vad/.
   */
  assetPath: string;
}

// Silero v5 is better calibrated than the legacy model, so it takes higher thresholds.
// redemptionMs: how long a pause ends the utterance. Older and first-time users pause mid-sentence, so not too short.
const NORMAL = { positiveSpeechThreshold: 0.5, negativeSpeechThreshold: 0.35, minSpeechMs: 400 };
const STRICT = { positiveSpeechThreshold: 0.8, negativeSpeechThreshold: 0.5, minSpeechMs: 600 };

export function createVadListener(opts: VadListenerOptions): Listener {
  let vad: MicVAD | undefined;
  let loading: Promise<MicVAD> | undefined;
  let listening = false;
  /** Between confirmed speech and its end: the stretch the level meter shows. */
  let hearing = false;
  const heard = () => {
    hearing = false;
    opts.onLevel?.(0);
  };

  const load = () =>
    (loading ??= MicVAD.new({
      model: 'v5',
      baseAssetPath: opts.assetPath,
      onnxWASMBasePath: opts.assetPath,
      startOnLoad: false,
      ...NORMAL,
      redemptionMs: 1000,
      preSpeechPadMs: 400,
      ortConfig: (ort) => {
        ort.env.logLevel = 'error';
        ort.env.wasm.numThreads = 1; // threads need cross-origin isolation, which a plain page doesn't have
      },
      onSpeechRealStart: () => {
        hearing = true;
        opts.onSpeechStart();
      },
      onFrameProcessed: (_p, f) => {
        if (hearing) opts.onLevel?.(Math.min(1, Math.sqrt(f.reduce((s, v) => s + v * v, 0) / f.length) * 6));
      },
      onVADMisfire: () => {
        heard();
        opts.onMisfire?.();
      },
      onSpeechEnd: (audio) => {
        heard();
        opts.onSpeech(encodeWav16(audio), audio.length / SAMPLE_RATE);
      },
    }).then(
      (v) => (vad = v),
      (e: unknown) => {
        loading = undefined;
        throw e;
      },
    ));

  return {
    get listening() {
      return listening;
    },
    async start() {
      try {
        await (await load()).start();
        listening = true;
      } catch (e) {
        listening = false;
        const err = e instanceof Error ? e : new Error(String(e));
        opts.onError?.(err);
        throw err;
      }
    },
    async pause() {
      listening = false;
      heard();
      await vad?.pause();
    },
    setStrict(strict) {
      vad?.setOptions(strict ? STRICT : NORMAL);
    },
    async destroy() {
      listening = false;
      await vad?.destroy();
      vad = undefined;
      loading = undefined;
    },
  };
}
