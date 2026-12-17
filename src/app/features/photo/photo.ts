import { InjectionToken } from '@angular/core';
import * as z from 'zod/mini';
import { PlannedTaskSchema } from '../plan/plan';

/**
 * Lesson 5.2: what the server sends back for a photo of your notes. `seen` and `unreadable` are shown to the user:
 * you check what Gemini READ before you add anything, and a note it couldn't read is counted, never guessed.
 */
export const PhotoReplySchema = z.object({
  seen: z.array(z.string().check(z.maxLength(160))).check(z.maxLength(20)),
  unreadable: z.number().check(z.int(), z.minimum(0), z.maximum(20)),
  tasks: z.array(PlannedTaskSchema).check(z.maxLength(10)),
});

export type PhotoReply = z.infer<typeof PhotoReplySchema>;

export const parsePhotoReply = (raw: unknown): PhotoReply => z.object({ result: PhotoReplySchema }).parse(raw).result;

/** The longest side we send. A phone photo is 4,000 px and 3–5 MB; Gemini doesn't need that to read a sticky note. */
export const MAX_SIDE = 1600;

/** Turns the file the user picked into what we upload. Behind a token: tests give a fake, no canvas needed. */
export interface PhotoShrinker {
  /** Fails when the browser cannot read the file as an image (a HEIC photo in Chrome, a PDF renamed .jpg…). */
  shrink(file: Blob): Promise<Blob>;
}

export const PHOTO_SHRINKER = new InjectionToken<PhotoShrinker>('PHOTO_SHRINKER', {
  factory: () => ({ shrink: (file) => shrinkImage(file) }),
});

/** Any image the browser can show → a JPEG at most MAX_SIDE px long. createImageBitmap applies the photo's EXIF rotation. */
export async function shrinkImage(file: Blob, maxSide = MAX_SIDE, quality = 0.85): Promise<Blob> {
  const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
  try {
    const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height)); // never enlarge a small photo
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    return await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Could not encode the photo.'))), 'image/jpeg', quality));
  } finally {
    bitmap.close(); // a decoded 12-megapixel photo is ~48 MB of memory: free it now
  }
}
