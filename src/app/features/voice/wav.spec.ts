import { encodeWav } from './wav';

describe('encodeWav (Lesson 5.1: the format Gemini always reads)', () => {
  it('writes a 16-bit mono PCM header, then the samples', async () => {
    const wav = encodeWav(new Float32Array([0, 1, -1, 0.5, 2]), 16_000); // 2 is out of range: it is clipped
    expect(wav.type).toBe('audio/wav');
    expect(wav.size).toBe(44 + 5 * 2);

    const view = new DataView(await wav.arrayBuffer());
    const text = (at: number, n: number) => String.fromCharCode(...new Uint8Array(view.buffer, at, n));
    expect([text(0, 4), text(8, 4), text(12, 4), text(36, 4)]).toEqual(['RIFF', 'WAVE', 'fmt ', 'data']);
    expect(view.getUint16(20, true)).toBe(1); // PCM
    expect(view.getUint16(22, true)).toBe(1); // mono
    expect(view.getUint32(24, true)).toBe(16_000);
    expect(view.getUint32(28, true)).toBe(32_000); // 32 kB a second
    expect(view.getUint32(40, true)).toBe(10);
    expect([0, 1, 2, 3, 4].map((i) => view.getInt16(44 + i * 2, true))).toEqual([0, 32767, -32767, 16383, 32767]);
  });
});
