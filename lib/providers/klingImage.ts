/**
 * Kling AI image generation provider — replaces fal.ai FLUX when
 * IMAGE_PROVIDER=kling. One vendor, one key, one bill.
 *
 * Model routing:
 *   - Face reference photos provided → kling-v1-5 with image_reference:"face"
 *     (the only Kling image model with human_fidelity tuning for keeping a
 *     specific person's face consistent across scenes)
 *   - No references → KLING_IMAGE_MODEL (default kling-v3, best quality/$)
 *
 * Endpoint: POST /v1/images/generations → poll → task_result.images[0].url
 * Docs: ~/doc-kbs/kling-api-docs/source/03-image/01-kling-image-3-0-omni.md
 */

import type { AspectRatio, ImageGenInput, ImageGenProvider, ImageGenResult } from './types';
import { klingSubmit, klingPoll, toKlingMedia } from './klingCore';

const CREATE_PATH = '/v1/images/generations';

const KLING_RATIO: Record<AspectRatio, string> = {
  portrait: '9:16',
  square: '1:1',
  landscape: '16:9',
};

export class KlingImageProvider implements ImageGenProvider {
  readonly name = 'kling-image';

  async generateImage(input: ImageGenInput): Promise<ImageGenResult> {
    const hasRefs = (input.referenceImageUrls?.length ?? 0) > 0;
    const model = hasRefs
      ? process.env.KLING_IMAGE_REF_MODEL || 'kling-v1-5'
      : process.env.KLING_IMAGE_MODEL || 'kling-v3';

    const body: Record<string, unknown> = {
      model_name: model,
      prompt: input.prompt,
      aspect_ratio: KLING_RATIO[input.aspectRatio] ?? '9:16',
      resolution: process.env.KLING_IMAGE_RESOLUTION || '2k',
      n: 1,
    };

    if (hasRefs && input.referenceImageUrls) {
      // Only one reference image is supported per request; use the first photo.
      body.image = await toKlingMedia(input.referenceImageUrls[0]);
      body.image_reference = 'face';
      body.image_fidelity = Number(process.env.KLING_IMAGE_FIDELITY || 0.55);
      body.human_fidelity = Number(process.env.KLING_HUMAN_FIDELITY || 0.6);
      // kling-v1-5 only supports 1k output.
      if (model.startsWith('kling-v1')) body.resolution = '1k';
    }

    const taskId = await klingSubmit({ path: CREATE_PATH, body });

    // Images complete in ~20–60s.
    const result = await klingPoll(CREATE_PATH, taskId, {
      intervalMs: 5000,
      timeoutMs: 5 * 60 * 1000,
    });

    const imageUrl = result.images?.[0]?.url;
    if (!imageUrl) throw new Error('Kling image succeeded but no image URL');

    return { imageUrl };
  }
}
