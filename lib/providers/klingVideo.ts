/**
 * Kling AI image-to-video provider (international API).
 *
 * Auth is a short-lived JWT (HS256) minted from your Access Key + Secret Key.
 * We cache the token for 25 minutes (they expire at 30) and re-mint on demand.
 *
 * Flow:
 *   1. POST /v1/videos/image2video with { model_name, image, prompt, duration, aspect_ratio, ... }
 *   2. Extract data.task_id
 *   3. GET  /v1/videos/image2video/{task_id} every 7s until task_status === 'succeed' | 'failed'
 *   4. Read data.task_result.videos[0].url
 *
 * Docs: https://kling.ai/document-api/apiReference/model/imageToVideo
 */

import jwt from 'jsonwebtoken';
import type { VideoGenInput, VideoGenProvider, VideoGenResult } from './types';
import { pollUntil } from './http';

const API_BASE = process.env.KLING_API_BASE || 'https://api.klingai.com';

// Token cache — re-mint at 25 min (tokens expire at 30).
let cachedToken: string | null = null;
let cachedTokenAt = 0;
const TOKEN_TTL_MS = 25 * 60 * 1000;

function mintToken(): string {
  const ak = process.env.KLING_ACCESS_KEY;
  const sk = process.env.KLING_SECRET_KEY;
  if (!ak || !sk) {
    throw new Error('KLING_ACCESS_KEY / KLING_SECRET_KEY not set. Get them at https://klingai.com');
  }
  const now = Math.floor(Date.now() / 1000);
  return jwt.sign(
    { iss: ak, exp: now + 1800, nbf: now - 5, iat: now },
    sk,
    { algorithm: 'HS256', header: { alg: 'HS256', typ: 'JWT' } }
  );
}

function getToken(): string {
  if (cachedToken && Date.now() - cachedTokenAt < TOKEN_TTL_MS) return cachedToken;
  cachedToken = mintToken();
  cachedTokenAt = Date.now();
  return cachedToken;
}

function authHeaders(): Record<string, string> {
  return {
    Authorization: `Bearer ${getToken()}`,
    'Content-Type': 'application/json',
  };
}

export class KlingVideoProvider implements VideoGenProvider {
  readonly name = 'kling';

  async generateVideo(input: VideoGenInput): Promise<VideoGenResult> {
    const model = process.env.KLING_MODEL || 'kling-v2';
    const duration = String(input.durationSeconds ?? 5);

    const body: Record<string, unknown> = {
      model_name: model,
      image: input.imageUrl,
      prompt: input.prompt,
      aspect_ratio: input.aspectRatio || '9:16',
      duration, // Kling expects a string
      cfg_scale: 0.5,
    };
    if (input.negativePrompt) body.negative_prompt = input.negativePrompt;

    // kling-v2 may not honor the `mode` param; only set it for v1.x.
    if (model.startsWith('kling-v1')) {
      body.mode = 'std';
    }

    const submit = await fetch(`${API_BASE}/v1/videos/image2video`, {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify(body),
    });

    if (!submit.ok) {
      throw new Error(`Kling submit failed (${submit.status}): ${await submit.text()}`);
    }

    const submitData = await submit.json();
    const taskId: string | undefined = submitData?.data?.task_id;
    if (!taskId) {
      throw new Error(`Kling submit returned no task_id: ${JSON.stringify(submitData)}`);
    }

    // Poll task status.
    const result = await pollUntil<{
      videoUrl: string;
      posterUrl?: string;
    }>({
      fn: async () => {
        const r = await fetch(`${API_BASE}/v1/videos/image2video/${taskId}`, {
          headers: authHeaders(),
        });
        if (!r.ok) throw new Error(`Kling status failed (${r.status})`);
        const d = await r.json();
        const status: string = d?.data?.task_status;

        if (status === 'succeed') {
          const video = d?.data?.task_result?.videos?.[0];
          if (!video?.url) throw new Error('Kling succeeded but no video URL');
          return { done: true, value: { videoUrl: video.url, posterUrl: video.cover_image_url } };
        }
        if (status === 'failed') {
          const msg = d?.data?.task_result?.videos?.[0]?.url
            ? '' : (d?.data?.task_result?.msg || 'task failed');
          throw new Error(`Kling task failed: ${msg}`);
        }
        return { done: false };
      },
      intervalMs: 7000,
      timeoutMs: 30 * 60 * 1000, // 30 min
    });

    return result;
  }
}
