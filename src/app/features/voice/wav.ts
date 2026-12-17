/**
 * Lesson 5.1: a real finding. Gemini never answered Chrome's own MediaRecorder WebM (no answer in 60 s, two models),
 * but answered the SAME Opus audio in 29 s once ffmpeg rewrote only the container. Chrome writes WebM as a live
 * stream. So the app sends WAV: plain 16-bit samples, which every browser can make and Gemini always reads.
 */

/** 16 kHz mono: what Gemini uses anyway. 32 kB a second, 960 kB for the full 30 seconds. */
export const WAV_RATE = 16_000;

/** Samples (-1…1) → a 16-bit PCM WAV file: a 44-byte header, then the samples. */
export function encodeWav(samples: Float32Array, rate = WAV_RATE): Blob {
  const view = new DataView(new ArrayBuffer(44 + samples.length * 2));
  const text = (at: number, s: string) => [...s].forEach((c, i) => view.setUint8(at + i, c.charCodeAt(0)));
  text(0, 'RIFF');
  view.setUint32(4, 36 + samples.length * 2, true); // the file size after this field
  text(8, 'WAVE');
  text(12, 'fmt ');
  view.setUint32(16, 16, true); // the fmt block is 16 bytes
  view.setUint16(20, 1, true); // 1 = PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, rate, true);
  view.setUint32(28, rate * 2, true); // bytes per second
  view.setUint16(32, 2, true); // bytes per sample
  view.setUint16(34, 16, true); // bits per sample
  text(36, 'data');
  view.setUint32(40, samples.length * 2, true);
  samples.forEach((s, i) => view.setInt16(44 + i * 2, Math.max(-1, Math.min(1, s)) * 0x7fff, true));
  return new Blob([view.buffer], { type: 'audio/wav' });
}

/** Any recording the browser can play → 16 kHz mono WAV. Web Audio decodes and resamples it: no library. */
export async function toWav(recording: Blob, rate = WAV_RATE): Promise<Blob> {
  const context = new AudioContext();
  try {
    const decoded = await context.decodeAudioData(await recording.arrayBuffer());
    const offline = new OfflineAudioContext(1, Math.ceil(decoded.duration * rate), rate); // 1 channel at 16 kHz
    const source = offline.createBufferSource();
    source.buffer = decoded;
    source.connect(offline.destination);
    source.start();
    return encodeWav((await offline.startRendering()).getChannelData(0), rate);
  } finally {
    await context.close();
  }
}
