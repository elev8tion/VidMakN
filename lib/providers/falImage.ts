/**
 * fal.ai image generation provider.
 *
 * Uses the queued API (queue.fal.run) for reliability:
 *   1. POST {model}/requests  → submit, get request_id
 *   2. GET  {request_id}/status → IN_QUEUE | IN_PROGRESS | COMPLETED
 *   3. GET  {request_id}        → result body, images[0].url
 *
 * Reference-image support: when referenceImageUrls are provided, switches to the
 * image-to-image variant of the configured model and includes the first URL as
 * the `image_url` field — keeps the subject's face consistent.
 *
 * Docs: https://fal.ai/docs/documentation/model-apis/inference/queue
 */

import type { ImageGenInput, ImageGenProvider, ImageGenResult, AspectRatio } from './types';
import { pollUntil } from './http';

const QUEUE_BASE = 'https://queue.fal.run';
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
      body.image_url = input.referenceImageUrls[0];
      body.strength = 0.6; // balance reference fidelity vs prompt control
    }

    const submit = await fetch(`${QUEUE_BASE}/${model}/requests`, {
      method: 'POST',
      headers: {
        Authorization: AUTH,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
    });

    if (!submit.ok) {
      throw new Error(`fal submit failed (${submit.status}): ${await submit.text()}`);
    }

    const submitData = await submit.json();
    const responseUrl: string | undefined = submitData?.response_url;
    const statusUrl: string | undefined = submitData?.status_url;
    if (!responseUrl || !statusUrl) {
      throw new Error('fal submit returned no status/response URLs');
    }

    // Poll status until COMPLETED.
    await pollUntil({
      fn: async () => {
        const s = await fetch(statusUrl, { headers: { Authorization: AUTH } });
        if (!s.ok) throw new Error(`fal status failed (${s.status})`);
        const data = await s.json();
        const status: string = data?.status;
        return { done: status === 'COMPLETED', value: undefined };
      },
      intervalMs: 3000,
      timeoutMs: 180_000, // 3 min — FLUX dev is usually <60s
    });

    // Fetch the result.
    const result = await fetch(responseUrl, { headers: { Authorization: AUTH } });
    if (!result.ok) {
      throw new Error(`fal result fetch failed (${result.status})`);
    }
    const resultData = await result.json();
    const imageUrl: string | undefined = resultData?.images?.[0]?.url;
    if (!imageUrl) {
      throw new Error('fal returned no image URL');
    }

    return { imageUrl };
  }
}
