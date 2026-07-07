/**
 * FASHN virtual try-on via fal.ai — purpose-built garment try-on model.
 * $0.075/generation, 864x1296 output, preserves logos/text/patterns.
 *
 * Uses fal's synchronous endpoint (fal.run) like falImage.ts — one POST,
 * finished image in the response. FASHN accepts URL or base64 for both
 * images; local /api/uploads paths are inlined as data URIs since fal
 * can't fetch localhost.
 *
 * Docs: https://fal.ai/models/fal-ai/fashn/tryon/v1.6/api
 */

import type { TryOnInput, TryOnProvider, TryOnResult } from './types';
import { readStoredFile } from './storage';

const SYNC_BASE = 'https://fal.run';

async function toFalMedia(ref: string): Promise<string> {
  const uploadMatch = ref.match(/\/api\/uploads\/([a-z0-9-]+)(?:$|\?)/i);
  if (uploadMatch) {
    const stored = await readStoredFile(uploadMatch[1]);
    if (!stored) throw new Error(`Local upload not found for fal input: ${ref}`);
    return `data:${stored.meta.content_type};base64,${stored.buffer.toString('base64')}`;
  }
  return ref;
}

export class FashnTryOnProvider implements TryOnProvider {
  readonly name = 'fashn';

  async tryOn(input: TryOnInput): Promise<TryOnResult> {
    if (!process.env.FAL_KEY) {
      throw new Error('FAL_KEY not set. Get one at https://fal.ai/dashboard/keys');
    }
    const model = process.env.FAL_TRYON_MODEL || 'fal-ai/fashn/tryon/v1.6';

    const res = await fetch(`${SYNC_BASE}/${model}`, {
      method: 'POST',
      headers: {
        Authorization: `Key ${process.env.FAL_KEY}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model_image: await toFalMedia(input.humanImage),
        garment_image: await toFalMedia(input.clothImage),
        category: input.category ?? 'auto',
        garment_photo_type: input.clothPhotoType ?? 'auto',
        mode: process.env.FAL_TRYON_MODE || 'balanced', // performance | balanced | quality
        output_format: 'png',
      }),
    });

    if (!res.ok) {
      throw new Error(`FASHN try-on failed (${res.status}): ${(await res.text()).slice(0, 300)}`);
    }

    const data = await res.json();
    const imageUrl: string | undefined = data?.images?.[0]?.url;
    if (!imageUrl) throw new Error('FASHN try-on returned no image URL');
    return { imageUrl };
  }
}
