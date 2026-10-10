import { describe, expect, it } from 'vitest';
import { encodeWav16, MAX_CLIP_SECONDS } from './wav';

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
