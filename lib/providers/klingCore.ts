/**
 * Shared Kling AI API core — auth, task submit/poll, media coercion.
 *
 * Auth: plain API Key (`Authorization: Bearer <KLING_API_KEY>`). Verified
 * 2026-07 to work on ALL endpoints including /v1/* (the docs' claim that
 * older models need AccessKey/SecretKey JWT is outdated for API-key accounts).
 *
 * All Kling generation endpoints share the same async pattern:
 *   POST <createPath>  → data.task_id
 *   GET  <createPath>/{task_id} every N s until task_status ∈ succeed|failed
 */

import { readStoredFile } from './storage';
import { pollUntil } from './http';

export const KLING_API_BASE = process.env.KLING_API_BASE || 'https://api-singapore.klingai.com';

export function klingAuthHeaders(): Record<string, string> {
  const apiKey = process.env.KLING_API_KEY;
  if (!apiKey) {
    throw new Error('KLING_API_KEY not set. Get one at https://klingai.com (console → API Key)');
  }
  return {
    Authorization: `Bearer ${apiKey}`,
    'Content-Type': 'application/json',
  };
}

/**
 * Coerce a media reference into what Kling accepts (URL or raw base64).
 *
 * - Absolute http(s) URL → passed through (must be publicly reachable)
 * - Local read-back path (/api/uploads/{id}) → bytes read from disk, base64'd.
 *   This removes the need for NEXT_PUBLIC_BASE_URL / a public tunnel in dev:
 *   Kling's image/audio params accept raw base64 directly.
 * - Anything else → assumed to already be base64
 */
export async function toKlingMedia(ref: string): Promise<string> {
  // Our own read-back path (relative OR absolute, e.g. http://localhost:3000/
  // api/uploads/{id}) → read bytes from disk. Kling can't fetch localhost, and
  // even for deployed hosts inline base64 avoids the public-URL requirement.
  const uploadMatch = ref.match(/\/api\/uploads\/([a-z0-9-]+)(?:$|\?)/i);
  if (uploadMatch) {
    const stored = await readStoredFile(uploadMatch[1]);
    if (!stored) throw new Error(`Local upload not found for Kling input: ${ref}`);
    return stored.buffer.toString('base64');
  }

  if (/^https?:\/\//.test(ref)) return ref;

  return ref; // assume already base64
}

interface SubmitOptions {
  /** e.g. '/v1/videos/image2video' */
  path: string;
  body: Record<string, unknown>;
  /** Max attempts when Kling returns 1303 (concurrency full). */
  maxAttempts?: number;
}

/**
 * Submit a generation task. Retries with exponential backoff on code 1303
 * (concurrency limit) per Kling's recommended strategy — initial delay ≥ 1s.
 */
export async function klingSubmit({ path, body, maxAttempts = 5 }: SubmitOptions): Promise<string> {
  let delayMs = 2000;

  for (let attempt = 1; ; attempt++) {
    const res = await fetch(`${KLING_API_BASE}${path}`, {
      method: 'POST',
      headers: klingAuthHeaders(),
      body: JSON.stringify(body),
    });

    const text = await res.text();
    let data: any;
    try {
      data = JSON.parse(text);
    } catch {
      throw new Error(`Kling submit failed (${res.status}): ${text.slice(0, 300)}`);
    }

    if (res.ok && data?.data?.task_id) return data.data.task_id as string;

    // 1303 = concurrency/QPS over resource pack limit → back off and retry.
    if (data?.code === 1303 && attempt < maxAttempts) {
      await new Promise((r) => setTimeout(r, delayMs));
      delayMs *= 2;
      continue;
    }

    throw new Error(
      `Kling submit failed (${res.status}) code=${data?.code}: ${data?.message || text.slice(0, 300)}`
    );
  }
}

export interface KlingTaskResult {
  videos?: Array<{ id?: string; url: string; duration?: string; cover_image_url?: string }>;
  images?: Array<{ index?: number; url: string }>;
}

/** Poll a task until succeed/failed; returns task_result. */
export async function klingPoll(
  path: string,
  taskId: string,
  { intervalMs = 7000, timeoutMs = 30 * 60 * 1000 } = {}
): Promise<KlingTaskResult> {
  return pollUntil<KlingTaskResult>({
    fn: async () => {
      const r = await fetch(`${KLING_API_BASE}${path}/${taskId}`, { headers: klingAuthHeaders() });
      if (!r.ok) throw new Error(`Kling status failed (${r.status})`);
      const d = await r.json();
      const status: string = d?.data?.task_status;

      if (status === 'succeed') {
        const result = d?.data?.task_result;
        if (!result) throw new Error('Kling succeeded but returned no task_result');
        return { done: true, value: result };
      }
      if (status === 'failed') {
        throw new Error(`Kling task failed: ${d?.data?.task_status_msg || 'unknown reason'}`);
      }
      return { done: false };
    },
    intervalMs,
    timeoutMs,
  });
}
