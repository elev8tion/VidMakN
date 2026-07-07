/**
 * fal.ai image generation provider.
 *
 * Uses the synchronous API (fal.run) — one POST, response comes back with
 * the finished image already. (The queue-based flow at queue.fal.run is
 * documented but its result-fetch endpoint 404s for this model/account as
 * of 2026-07 — POST {model}/requests submits and GET .../requests/{id}
 * status polls fine, but GET response_url for the final result reliably
 * 404s with a mismatched path, even immediately after submit. fal.run's
 * synchronous endpoint sidesteps that entirely.)
 *
 * Reference-image support: when referenceImageUrls are provided, switches to the
 * image-to-image variant of the configured model and includes the first URL as
 * the `image_url` field — keeps the subject's face consistent.
 *
 * Docs: https://fal.ai/docs/documentation/model-apis/inference/sync
 */

import type { ImageGenInput, ImageGenProvider, ImageGenResult, AspectRatio } from './types';
import { toFalMedia } from './falMedia';

const SYNC_BASE = 'https://fal.run';
const AUTH = `Key ${process.env.FAL_KEY}`;

// fal has no "9:16" preset — uses explicit W×H.
const SIZE_BY_RATIO: Record<AspectRatio, { width: number; height: number }> = {
  portrait: { width: 768, height: 1344 },
  square: { width: 1024, height: 1024 },
  landscape: { width: 1344, height: 768 },
};

export class FalImageProvider implements ImageGenProvider {
  readonly name = 'fal';

  async generateImage(input: ImageGenInput): Promise<ImageGenResult> {
    if (!process.env.FAL_KEY) {
      throw new Error('FAL_KEY not set. Get one at https://fal.ai/dashboard/keys');
    }

    // Switch model to the image-to-image variant when we have face references.
    // The base model can be overridden via FAL_IMAGE_MODEL; if the caller sets
    // FAL_IMAGE_MODEL directly and provides references, we honor it verbatim.
    const baseModel = process.env.FAL_IMAGE_MODEL || 'fal-ai/flux/dev';
    const hasRefs = (input.referenceImageUrls?.length ?? 0) > 0;
    const model = hasRefs && !process.env.FAL_IMAGE_MODEL
      ? 'fal-ai/flux/dev/image-to-image'
      : baseModel;

    const body: Record<string, unknown> = {
      prompt: input.prompt,
      image_size: SIZE_BY_RATIO[input.aspectRatio] ?? SIZE_BY_RATIO.portrait,
      num_images: 1,
      num_inference_steps: 28,
      guidance_scale: 3.5,
      output_format: 'png',
    };

    if (hasRefs && input.referenceImageUrls) {
      // image-to-image takes the first reference; later refs ignored by FLUX.
      body.image_url = await toFalMedia(input.referenceImageUrls[0]);
      body.strength = 0.6; // balance reference fidelity vs prompt control
    }

    const res = await fetch(`${SYNC_BASE}/${model}`, {
      method: 'POST',
      headers: {
        Authorization: AUTH,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
    });

    if (!res.ok) {
      throw new Error(`fal request failed (${res.status}): ${await res.text()}`);
    }

    const resultData = await res.json();
    const imageUrl: string | undefined = resultData?.images?.[0]?.url;
    if (!imageUrl) {
      throw new Error(`fal returned no image URL: ${JSON.stringify(resultData)}`);
    }

    return { imageUrl };
  }
}
