/**
 * Kling AI image-to-video provider (international API).
 *
 * Auth: plain API Key (`Authorization: Bearer <KLING_API_KEY>`) — works for
 * all endpoints including /v1/*, verified 2026-07.
 *
 * Flow:
 *   1. POST /v1/videos/image2video (retries on 1303 concurrency errors)
 *   2. Poll GET /v1/videos/image2video/{task_id} until succeed | failed
 *   3. Read data.task_result.videos[0].url
 *
 * Notes vs. older revisions of this file:
 *   - `image` accepts raw base64, so local /api/uploads paths are coerced to
 *     base64 (no public URL / NEXT_PUBLIC_BASE_URL needed for Kling).
 *   - `mode` IS supported on v2/v3 (std=720p, pro=1080p; v3 also takes "4k").
 *     Default pro, override with KLING_VIDEO_MODE.
 *   - duration is 3–15 seconds on current models (not just 5/10).
 *   - cfg_scale is ignored by v2.x models, so it's only sent for v1/v3.
 *   - image_tail (end-frame) and multi-shot storyboards supported on v3.
 *
 * Docs: ~/doc-kbs/kling-api-docs/source/02-video/02-kling-3-0-omni.md
 */

import type { VideoGenInput, VideoGenProvider, VideoGenResult } from './types';
import { klingSubmit, klingPoll, toKlingMedia } from './klingCore';

const CREATE_PATH = '/v1/videos/image2video';

export class KlingVideoProvider implements VideoGenProvider {
  readonly name = 'kling';

  async generateVideo(input: VideoGenInput): Promise<VideoGenResult> {
    const model = process.env.KLING_MODEL || 'kling-v2-6';
    const mode = process.env.KLING_VIDEO_MODE || 'pro';
    const duration = String(Math.min(15, Math.max(3, input.durationSeconds ?? 5)));

    const body: Record<string, unknown> = {
      model_name: model,
      image: await toKlingMedia(input.imageUrl),
      prompt: input.prompt,
      aspect_ratio: input.aspectRatio || '9:16',
      duration,
      mode,
    };
    if (input.negativePrompt) body.negative_prompt = input.negativePrompt;
    if (input.imageTailUrl) body.image_tail = await toKlingMedia(input.imageTailUrl);

    // cfg_scale is not supported on v2.x — only send where it has effect.
    if (!model.startsWith('kling-v2')) {
      body.cfg_scale = 0.5;
    }

    // Multi-shot storyboard (v3 models): up to 6 shots with continuity.
    if (input.shots?.length) {
      body.multi_shot = true;
      body.shot_type = 'customize';
      body.multi_prompt = input.shots.slice(0, 6).map((s, i) => ({
        index: i + 1,
        prompt: s.prompt,
        duration: String(s.durationSeconds),
      }));
      body.duration = String(
        Math.min(15, input.shots.reduce((sum, s) => sum + s.durationSeconds, 0))
      );
    }

    const taskId = await klingSubmit({ path: CREATE_PATH, body });

    const result = await klingPoll(CREATE_PATH, taskId);
    const video = result.videos?.[0];
    if (!video?.url) throw new Error('Kling succeeded but no video URL');

    return { videoUrl: video.url, posterUrl: video.cover_image_url };
  }
}
