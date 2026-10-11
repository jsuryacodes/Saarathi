/** Bhashini ASR takes about 20 s per clip; keep headroom. */
export const MAX_CLIP_SECONDS = 18;
export const SAMPLE_RATE = 16000;

/**
 * Float samples (-1..1, 16 kHz mono, as the VAD hands them over) → 16-bit PCM WAV.
 * Clips longer than MAX_CLIP_SECONDS keep their start: the request is usually at the beginning.
 */
export function encodeWav16(samples: Float32Array, sampleRate = SAMPLE_RATE): Blob {
  const n = Math.min(samples.length, MAX_CLIP_SECONDS * sampleRate);
  const buf = new ArrayBuffer(44 + n * 2);
  const v = new DataView(buf);
  const ascii = (at: number, s: string) => [...s].forEach((c, i) => v.setUint8(at + i, c.charCodeAt(0)));
  ascii(0, 'RIFF');
  v.setUint32(4, 36 + n * 2, true);
  ascii(8, 'WAVE');
  ascii(12, 'fmt ');
  v.setUint32(16, 16, true); // fmt chunk size
  v.setUint16(20, 1, true); // PCM
  v.setUint16(22, 1, true); // mono
  v.setUint32(24, sampleRate, true);
  v.setUint32(28, sampleRate * 2, true); // byte rate
  v.setUint16(32, 2, true); // block align
  v.setUint16(34, 16, true); // bits per sample
  ascii(36, 'data');
  v.setUint32(40, n * 2, true);
  for (let i = 0; i < n; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]!));
    v.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  return new Blob([buf], { type: 'audio/wav' });
}

/**
 * Microphone audio (usually 48 kHz) → 16 kHz for the ASR. Downsampling averages the input samples each output
 * sample covers, which also low-passes the signal; upsampling interpolates linearly.
 * ponytail: box filter, not windowed sinc; enough for speech ASR. Swap in a proper FIR if accuracy suffers.
 */
export function resample(input: Float32Array, from: number, to = SAMPLE_RATE): Float32Array {
  if (from === to) return input;
  const ratio = from / to;
  const out = new Float32Array(Math.floor(input.length / ratio));
  for (let i = 0; i < out.length; i++) {
    const start = i * ratio;
    if (ratio > 1) {
      const end = Math.min(Math.ceil(start + ratio), input.length);
      let sum = 0;
      for (let j = Math.floor(start); j < end; j++) sum += input[j]!;
      out[i] = sum / (end - Math.floor(start));
    } else {
      const j = Math.floor(start);
      const f = start - j;
      out[i] = input[j]! * (1 - f) + (input[j + 1] ?? input[j]!) * f;
    }
  }
  return out;
}
