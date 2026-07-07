/**
 * Kling Virtual Try-On (Kolors) — dresses the person in an image with a
 * catalog garment image.
 *
 * POST /v1/images/kolors-virtual-try-on { model_name, human_image, cloth_image }
 * Same async submit/poll pattern as the other Kling endpoints (klingCore).
 *
 * We chain single-garment calls for top + bottom instead of sending a
 * composited "upper+lower" combo image — each single-garment call has
 * unambiguous semantics per the v1-5 combo rules, at the cost of one extra
 * task when both are selected.
 */

import type { TryOnInput, TryOnProvider, TryOnResult } from './types';
import { klingSubmit, klingPoll, toKlingMedia } from './klingCore';

const TRYON_PATH = '/v1/images/kolors-virtual-try-on';

export interface TryOnRequest {
  /** Person image — URL, /api/uploads path, or base64. JPG/PNG ≤10MB, ≥300px. */
  humanImage: string;
  /** Garment image (product / white background). */
  clothImage: string;
}

export class KlingTryOnProvider implements TryOnProvider {
  readonly name = 'kling';

  async tryOn(input: TryOnInput): Promise<TryOnResult> {
    return applyTryOn({ humanImage: input.humanImage, clothImage: input.clothImage });
  }
}

export async function applyTryOn({ humanImage, clothImage }: TryOnRequest): Promise<{ imageUrl: string }> {
  const taskId = await klingSubmit({
    path: TRYON_PATH,
    body: {
      model_name: process.env.KLING_TRYON_MODEL || 'kolors-virtual-try-on-v1-5',
      human_image: await toKlingMedia(humanImage),
      cloth_image: await toKlingMedia(clothImage),
    },
  });

  const result = await klingPoll(TRYON_PATH, taskId, {
    intervalMs: 4000,
    timeoutMs: 10 * 60 * 1000,
  });

  const url = result.images?.[0]?.url;
  if (!url) throw new Error('Kling try-on succeeded but returned no image');
  return { imageUrl: url };
}
