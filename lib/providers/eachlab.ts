/**
 * EachLab (eachlabs.ai) provider — aggregator that proxies to ~600 models.
 *
 * One uniform prediction API works for both image and video roles; the only
 * difference is the model slug. Use this as a fallback if fal or Kling is down.
 *
 * Auth: X-API-Key header.
 *
 * Flow:
 *   1. POST /v1/prediction  { model, version, input }
 *   2. Extract data.id
 *   3. GET  /v1/prediction/{id} until status === 'success' | 'succeeded' | 'failed'
 *   4. Read result URL from data.output (model-specific key; we search common ones)
 *
 * Docs: https://docs.eachlabs.ai/api/predictions/create-prediction
 */

import type {
  ImageGenInput, ImageGenProvider, ImageGenResult,
  VideoGenInput, VideoGenProvider, VideoGenResult,
  TryOnInput, TryOnProvider, TryOnResult,
  AspectRatio,
} from './types';
import { pollUntil } from './http';
import { readStoredFile } from './storage';

const API_BASE = 'https://api.eachlabs.ai';

function headers(): Record<string, string> {
  if (!process.env.EACHLAB_API_KEY) {
    throw new Error('EACHLAB_API_KEY not set. Get one at https://eachlabs.ai');
  }
  return {
    'X-API-Key': process.env.EACHLAB_API_KEY,
    'Content-Type': 'application/json',
  };
}

/** Submit + poll a prediction; return the raw completed body. */
async function predict(model: string, input: Record<string, unknown>): Promise<any> {
  const submit = await fetch(`${API_BASE}/v1/prediction`, {
    method: 'POST',
    headers: headers(),
    body: JSON.stringify({ model, version: '0.0.1', input }),
  });

  if (!submit.ok) {
    throw new Error(`EachLab submit failed (${submit.status}): ${await submit.text()}`);
  }

  const submitData = await submit.json();
  const id: string | undefined =
    submitData?.data?.id ?? submitData?.id ?? submitData?.predictionID;
  if (!id) throw new Error('EachLab submit returned no prediction id');

  return pollUntil<any>({
    fn: async () => {
      const r = await fetch(`${API_BASE}/v1/prediction/${id}`, { headers: headers() });
      if (!r.ok) throw new Error(`EachLab status failed (${r.status})`);
      const d = await r.json();
      const status: string = (d?.data?.status ?? d?.status ?? '').toLowerCase();

      if (status === 'success' || status === 'succeeded') {
        return { done: true, value: d?.data ?? d };
      }
      if (status === 'failed' || status === 'cancelled') {
        throw new Error(`EachLab prediction ${status}: ${JSON.stringify(d)}`);
      }
      return { done: false };
    },
    intervalMs: 5000,
    timeoutMs: 30 * 60 * 1000,
  });
}

/** Pull the first URL out of an EachLab output object (key varies by model). */
function extractUrl(output: any): string | undefined {
  if (!output) return undefined;
  // Common shapes: output.url, output.image_url, output.video_url,
  // output.images[0].url, output.videos[0].url, output[0].url
  if (typeof output === 'string') return output;
  if (typeof output.url === 'string') return output.url;
  if (typeof output.image_url === 'string') return output.image_url;
  if (typeof output.video_url === 'string') return output.video_url;
  for (const arr of [output.images, output.videos, output.output]) {
    if (Array.isArray(arr) && arr[0]) {
      const u = typeof arr[0] === 'string' ? arr[0] : arr[0]?.url;
      if (typeof u === 'string') return u;
    }
  }
  return undefined;
}

// ── Face swap ───────────────────────────────────────────────────────────────

const FACESWAP_MODEL = process.env.EACHLAB_FACESWAP_MODEL || 'each-faceswap-v1';

/**
 * EachLab can't fetch our local /api/uploads paths (or any localhost URL) —
 * inline those as data URIs; public http(s) URLs pass through.
 */
async function toEachlabMedia(ref: string): Promise<string> {
  const uploadMatch = ref.match(/\/api\/uploads\/([a-z0-9-]+)(?:$|\?)/i);
  if (uploadMatch) {
    const stored = await readStoredFile(uploadMatch[1]);
    if (!stored) throw new Error(`Local upload not found for EachLab input: ${ref}`);
    return `data:${stored.meta.content_type};base64,${stored.buffer.toString('base64')}`;
  }
  return ref;
}

/** Swap `faceImage`'s face onto the person in `targetImage`. Returns a result image URL. */
export async function swapFace(opts: {
  faceImage: string;
  targetImage: string;
}): Promise<{ imageUrl: string }> {
  const result = await predict(FACESWAP_MODEL, {
    source_image: await toEachlabMedia(opts.faceImage),
    target_image_gif_or_video: await toEachlabMedia(opts.targetImage),
  });
  const imageUrl = extractUrl(result?.output ?? result);
  if (!imageUrl) throw new Error('EachLab face swap returned no image URL');
  return { imageUrl };
}

// ── Try-on role (IDM-VTON) ──────────────────────────────────────────────────

/**
 * IDM-VTON garment try-on (~$0.04/run, 1024x768). Budget alternative to
 * FASHN — older model, lower resolution, weaker on logo/pattern fidelity.
 */
export class IdmVtonTryOnProvider implements TryOnProvider {
  readonly name = 'idm-vton';

  async tryOn(input: TryOnInput): Promise<TryOnResult> {
    const garmentDes =
      input.clothDescription ||
      (input.category === 'tops'
        ? 'upper body garment'
        : input.category === 'bottoms'
          ? 'lower body garment'
          : 'garment');
    const result = await predict(process.env.EACHLAB_TRYON_MODEL || 'idm-vton', {
      human_img: await toEachlabMedia(input.humanImage),
      garm_img: await toEachlabMedia(input.clothImage),
      garment_des: garmentDes,
    });
    const imageUrl = extractUrl(result?.output ?? result);
    if (!imageUrl) throw new Error('IDM-VTON returned no image URL');
    return { imageUrl };
  }
}

// ── Image role ──────────────────────────────────────────────────────────────

const EACHLAB_SIZE: Record<AspectRatio, string> = {
  portrait: '9:16',
  square: '1:1',
  landscape: '16:9',
};

export class EachlabImageProvider implements ImageGenProvider {
  readonly name = 'eachlab';

  async generateImage(input: ImageGenInput): Promise<ImageGenResult> {
    const model = process.env.EACHLAB_IMAGE_MODEL;
    if (!model) throw new Error('EACHLAB_IMAGE_MODEL not set');

    const payload: Record<string, unknown> = {
      prompt: input.prompt,
      aspect_ratio: EACHLAB_SIZE[input.aspectRatio] ?? '9:16',
    };
    if (input.referenceImageUrls?.[0]) payload.image = input.referenceImageUrls[0];

    const result = await predict(model, payload);
    const imageUrl = extractUrl(result?.output ?? result);
    if (!imageUrl) throw new Error('EachLab returned no image URL');
    return { imageUrl };
  }
}

// ── Video role ──────────────────────────────────────────────────────────────

export class EachlabVideoProvider implements VideoGenProvider {
  readonly name = 'eachlab';

  async generateVideo(input: VideoGenInput): Promise<VideoGenResult> {
    const model = process.env.EACHLAB_VIDEO_MODEL;
    if (!model) throw new Error('EACHLAB_VIDEO_MODEL not set');

    const payload: Record<string, unknown> = {
      image: input.imageUrl,
      prompt: input.prompt,
      duration: input.durationSeconds ?? 5,
      aspect_ratio: input.aspectRatio || '9:16',
    };
    if (input.negativePrompt) payload.negative_prompt = input.negativePrompt;

    const result = await predict(model, payload);
    const videoUrl = extractUrl(result?.output ?? result);
    if (!videoUrl) throw new Error('EachLab returned no video URL');
    return { videoUrl };
  }
}
