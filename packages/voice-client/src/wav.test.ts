import { describe, expect, it } from 'vitest';
import { encodeWav16, MAX_CLIP_SECONDS, resample } from './wav';

const header = async (b: Blob) => new DataView(await b.arrayBuffer());

describe('encodeWav16', () => {
  it('writes a 16 kHz mono 16-bit PCM WAV', async () => {
    const v = await header(encodeWav16(new Float32Array([0, 1, -1, 0.5])));
    const ascii = (at: number) => String.fromCharCode(...[0, 1, 2, 3].map((i) => v.getUint8(at + i)));
    expect([ascii(0), ascii(8), ascii(12), ascii(36)]).toEqual(['RIFF', 'WAVE', 'fmt ', 'data']);
    expect(v.getUint16(20, true)).toBe(1); // PCM
    expect(v.getUint16(22, true)).toBe(1); // mono
    expect(v.getUint32(24, true)).toBe(16000);
    expect(v.getUint16(34, true)).toBe(16);
    expect(v.getUint32(40, true)).toBe(8);
    expect([0, 1, 2, 3].map((i) => v.getInt16(44 + i * 2, true))).toEqual([0, 32767, -32768, 16383]);
  });

  it('keeps only the first 18 seconds', async () => {
    const b = encodeWav16(new Float32Array(16000 * 25));
    expect(b.size).toBe(44 + MAX_CLIP_SECONDS * 16000 * 2);
  });
});

describe('resample', () => {
  const sine = (hz: number, rate: number, seconds = 1) =>
    Float32Array.from({ length: rate * seconds }, (_, i) => Math.sin((2 * Math.PI * hz * i) / rate));
  const crossings = (a: Float32Array) =>
    a.reduce((n, v, i) => (i && Math.sign(v) !== Math.sign(a[i - 1]!) ? n + 1 : n), 0);

  it('turns 48 kHz into 16 kHz, keeping length, level and pitch', () => {
    const out = resample(sine(440, 48000), 48000);
    expect(out.length).toBe(16000);
    expect(crossings(out)).toBeGreaterThanOrEqual(878); // 440 Hz: 880 zero crossings a second
    expect(crossings(out)).toBeLessThanOrEqual(882);
    expect(Math.max(...out)).toBeGreaterThan(0.95);
    expect(resample(new Float32Array(4800).fill(0.5), 48000).every((v) => Math.abs(v - 0.5) < 1e-6)).toBe(
      true,
    );
  });

  it('handles uneven ratios (44.1 kHz) and upsampling', () => {
    expect(resample(sine(300, 44100), 44100).length).toBe(16000);
    expect(crossings(resample(sine(300, 44100), 44100))).toBeGreaterThanOrEqual(598);
    expect(resample(sine(300, 8000), 8000).length).toBe(16000);
  });

  it('leaves 16 kHz audio alone', () => {
    const a = new Float32Array([0.1, 0.2]);
    expect(resample(a, 16000)).toBe(a);
  });
});
