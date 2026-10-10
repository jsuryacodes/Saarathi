import { encodeWav16, SAMPLE_RATE } from './wav';

/**
 * Push-to-talk: record from the microphone between start() and stop(), no voice detection involved. The fallback
 * when hands-free listening can't start, and the better choice in a noisy room.
 */
export interface Recorder {
  start(): Promise<void>;
  /** The recording as a 16 kHz WAV, or undefined if it was too short to be speech. */
  stop(): Promise<Blob | undefined>;
  readonly recording: boolean;
}

const MIN_SECONDS = 0.4;

export function createRecorder(): Recorder {
  let ctx: AudioContext | undefined;
  let stream: MediaStream | undefined;
  let node: ScriptProcessorNode | undefined;
  let chunks: Float32Array[] = [];

  async function release() {
    node?.disconnect();
    stream?.getTracks().forEach((t) => t.stop());
    await ctx?.close().catch(() => {});
    ctx = stream = node = undefined;
  }

  return {
    get recording() {
      return ctx !== undefined;
    },
    async start() {
      if (ctx) return;
      chunks = [];
      stream = await navigator.mediaDevices.getUserMedia({
        audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
      // The browser resamples the microphone to 16 kHz for us, the rate the ASR wants.
      ctx = new AudioContext({ sampleRate: SAMPLE_RATE });
      const source = ctx.createMediaStreamSource(stream);
      // ScriptProcessor is old but works everywhere without a separate worklet file; this is only a fallback.
      node = ctx.createScriptProcessor(4096, 1, 1);
      node.onaudioprocess = (e) => chunks.push(new Float32Array(e.inputBuffer.getChannelData(0)));
      source.connect(node);
      node.connect(ctx.destination); // silent: we never write the output buffer
    },
    async stop() {
      if (!ctx) return undefined;
      await release();
      const length = chunks.reduce((n, c) => n + c.length, 0);
      if (length < MIN_SECONDS * SAMPLE_RATE) return undefined;
      const all = new Float32Array(length);
      let at = 0;
      for (const c of chunks) {
        all.set(c, at);
        at += c.length;
      }
      chunks = [];
      return encodeWav16(all);
    },
  };
}

/** A spoken explanation for a microphone / voice-detector failure. */
export function micProblem(e: unknown): string {
  const name = (e as Error)?.name;
  if (name === 'NotAllowedError' || name === 'SecurityError')
    return 'The microphone is blocked. Allow it from the icon in the address bar, then press Resume listening.';
  if (name === 'NotFoundError' || name === 'OverconstrainedError')
    return 'I cannot find a microphone. Plug one in, then press Resume listening.';
  if (name === 'NotReadableError')
    return 'The microphone is busy in another app. Close it, then press Resume listening.';
  return 'Hands-free listening could not start. Press Control and Space, or the Push to talk button, to talk instead.';
}
