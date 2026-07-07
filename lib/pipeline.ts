/**
 * Generation pipeline — runs asynchronously after the route returns the jobId.
 *
 * Provider-agnostic: image/video gen go through the provider interfaces,
 * selected at runtime by IMAGE_PROVIDER / VIDEO_PROVIDER env vars.
 *
 * Lip-sync routing (LIPSYNC_PROVIDER env, default "kling"):
 *
 *   kling      — Kling Avatar API: scene image + audio → lip-synced video in
 *                ONE server-side call (collapses video-gen + lip-sync; no
 *                Python env needed). Original audio is then remuxed over the
 *                result for full fidelity.
 *   latentsync — legacy path: image→video provider, then local LatentSync
 *                subprocess (falls back to ffmpeg merge on failure)
 *   ffmpeg     — image→video provider, then plain audio merge (no mouth sync)
 *
 * Steps (kling path):
 *   1.  Scene image                                         0 → 30%
 *       a. scene-ref: face swap into authored scene photo (EachLab) — used
 *          when the shot has a ref image, EACHLAB_API_KEY is set, and no
 *          shoes/hats are selected; SCENE_REF_MODE=off disables it
 *       b. generative: text-to-image w/ face ref (image provider) — fallback
 *   1b. Virtual try-on of outfit       (Kling try-on)      30 → 35%  (when garments selected)
 *   2.  Avatar video w/ lip sync       (Kling avatar)      35 → 80%
 *   3.  Remux original audio (ffmpeg)                      80 → 88%
 *   4.  Upload final video to storage                      88 → 100%
 */

import { execFile } from 'child_process';
import { promisify } from 'util';
import { mkdtemp, readFile, rm, stat, writeFile } from 'fs/promises';
import { tmpdir } from 'os';
import path from 'path';

import { updateJob } from './jobStore';
import { SHOTS } from './data/shots';
import { ALL_ITEMS } from './data/outfits';
import type { GeneratePayload, Shot } from './types';
import { getImageProvider, getTryOnProvider, getVideoProvider } from './providers';
import { downloadFile } from './providers/http';
import { uploadBuffer, mirrorUrl, readStoredFile } from './providers/storage';
import { generateAvatarVideo } from './providers/klingAvatar';
import { swapFace } from './providers/eachlab';
import { getSceneRefUrl } from './data/shots';

const execFileAsync = promisify(execFile);

const FFMPEG = process.env.FFMPEG_PATH || '/opt/homebrew/bin/ffmpeg';

// Kling avatar limits: audio ≤5MB, 2–300s.
const AVATAR_MAX_AUDIO_BYTES = 5 * 1024 * 1024;

export async function runPipeline(jobId: string, payload: GeneratePayload): Promise<void> {
  const workDir = await mkdtemp(path.join(tmpdir(), `ve-${jobId}-`));

  try {
    const { photoUrls, audioUrl, shotStyle, creativePrompt, customOutfitDescription } = payload;

    // The client sends the scene ID (e.g. "stlac-21") — resolve it to the
    // authored scene so its motionPrompt/negativePrompt actually drive
    // generation. Free-text shotStyle still works as a direct description.
    const shot = SHOTS.find((s) => s.id === shotStyle);

    // Try-on needs the body visible in the scene image. Many shot keyword
    // sets bias toward tight portrait crops, and negative_prompt is
    // unavailable in img2img mode — so when an outfit will be applied,
    // steer framing through the positive prompt instead.
    const outfitMode = payload.outfitMode ?? 'catalog';
    const wantsFullBody =
      outfitMode === 'photo'
        ? Boolean(payload.outfitPhotoUrl)
        : outfitMode === 'catalog' &&
          Boolean(payload.outfitItemIds?.tops || payload.outfitItemIds?.bottoms);
    const scenePrompt = buildScenePrompt(
      shot,
      shotStyle,
      creativePrompt,
      customOutfitDescription,
      wantsFullBody
    );
    const motionPrompt = shot
      ? [shot.motionPrompt, creativePrompt].filter(Boolean).join('. ')
      : scenePrompt;

    // ── Step 1: produce the scene image ───────────────────────────────────
    await updateJob(jobId, { pipeline_step: 'image_gen', progress: 5 });

    // Scene-ref path (preferred): swap the user's face into the authored
    // scene photo — deterministic framing, and the output matches the
    // thumbnail the user picked. Requires an authored shot and a face-swap
    // provider key; skipped when shoes/hats are selected (a fixed photo
    // can't honor them — the generative prompt can). Any failure falls
    // through to the generative path.
    let sceneSourceUrl: string | null = null;
    const wantsUnswappableItems =
      outfitMode === 'catalog' &&
      Boolean(payload.outfitItemIds?.shoes || payload.outfitItemIds?.hats);
    if (
      shot &&
      !wantsUnswappableItems &&
      process.env.SCENE_REF_MODE !== 'off' &&
      process.env.EACHLAB_API_KEY
    ) {
      sceneSourceUrl = await faceSwapIntoSceneRef(jobId, shot.id, photoUrls[0]);
    }

    // Generative path (fallback): text-to-image with face reference.
    if (!sceneSourceUrl) {
      const imageProvider = getImageProvider();
      const imageResult = await imageProvider.generateImage({
        prompt: scenePrompt,
        aspectRatio: 'portrait',
        referenceImageUrls: photoUrls,
      });
      sceneSourceUrl = imageResult.imageUrl;
    }

    // Mirror the scene image into our storage so we control the URL.
    // (Provider URLs are public but ephemeral — Kling purges after 30 days.)
    await updateJob(jobId, { pipeline_step: 'video_gen', progress: 25 });
    const sceneImage = await mirrorUrl(sceneSourceUrl, `scene_${jobId}.png`, 'image/png');
    await updateJob(jobId, { preview_image_url: sceneImage.url, progress: 30 });

    // ── Step 1b: virtual try-on of the selected catalog garments ──────────
    // The outfit description is already in the scene prompt (a good prior);
    // try-on makes the garments pixel-exact. Non-fatal: on failure the
    // text-described scene continues through the pipeline unchanged.
    const dressedSceneUrl = await tryOnOutfit(jobId, sceneImage.url, payload);

    // Bring the audio local once — both branches need it.
    const audioPath = path.join(workDir, 'audio.mp3');
    await materialize(audioUrl, audioPath);

    const lipsyncProvider = process.env.LIPSYNC_PROVIDER || 'kling';
    let finalVideoPath: string;

    if (lipsyncProvider === 'kling' && (await canUseKlingAvatar(audioPath))) {
      // ── Steps 2–3 (kling): avatar video + lip sync in one call ──────────
      finalVideoPath = await klingAvatarBranch(jobId, workDir, dressedSceneUrl, audioPath, motionPrompt);
    } else {
      // ── Steps 2–4 (legacy): i2v provider, then LatentSync or ffmpeg ─────
      finalVideoPath = await videoThenLipsyncBranch(
        jobId,
        workDir,
        dressedSceneUrl,
        audioPath,
        motionPrompt,
        shot?.negativePrompt,
        lipsyncProvider
      );
    }

    // ── Final step: upload to storage ─────────────────────────────────────
    await updateJob(jobId, { pipeline_step: 'finalize', progress: 88 });

    const videoBuffer = await readFile(finalVideoPath);
    const stored = await uploadBuffer(videoBuffer, `clip_${jobId}.mp4`, 'video/mp4');

    await updateJob(jobId, {
      status: 'completed',
      pipeline_step: 'done',
      progress: 100,
      output_url: stored.url,
    });
  } catch (err: any) {
    console.error(`[pipeline:${jobId}]`, err.message);
    await updateJob(jobId, { status: 'failed', error_message: err.message });
  } finally {
    try {
      await rm(workDir, { recursive: true, force: true });
    } catch {}
  }
}

// ── Step 1 (scene-ref path): face swap into the authored scene photo ───────

/**
 * Swap the user's face into the scene's pre-authored reference photo
 * (scene-assets/refs/{id}.png — real model, fixed body-visible framing).
 * Returns the swapped image URL, or null when the ref is missing or the
 * swap fails — the caller then uses the generative path.
 */
async function faceSwapIntoSceneRef(
  jobId: string,
  sceneId: string,
  userPhotoUrl: string
): Promise<string | null> {
  const refUrl = getSceneRefUrl(sceneId);
  try {
    const head = await fetch(refUrl, { method: 'HEAD' });
    if (!head.ok) {
      console.warn(`[sceneref:${jobId}] no ref image for ${sceneId} (${head.status})`);
      return null;
    }
    const { imageUrl } = await swapFace({ faceImage: userPhotoUrl, targetImage: refUrl });
    return imageUrl;
  } catch (err: any) {
    console.warn(`[sceneref:${jobId}] face swap failed, using generative scene:`, err.message);
    return null;
  }
}

// ── Step 1b: virtual try-on ─────────────────────────────────────────────────

interface TryOnCall {
  clothImage: string;
  category: 'tops' | 'bottoms';
  clothPhotoType?: 'auto' | 'model' | 'flat-lay';
  clothDescription?: string;
}

/** Resolve the payload's outfit choice into a list of try-on calls. */
function buildTryOnCalls(payload: GeneratePayload, tryOnProvider: string): TryOnCall[] {
  const mode = payload.outfitMode ?? 'catalog';
  if (mode === 'none') return [];

  if (mode === 'photo') {
    if (!payload.outfitPhotoUrl) return [];
    const base = {
      clothImage: payload.outfitPhotoUrl,
      clothPhotoType: 'model' as const,
    };
    // Kling v1-5 accepts one combo image (upper+lower) — two identical
    // full-body refs violate its combo rules. FASHN/IDM-VTON need per-slot calls.
    if (tryOnProvider === 'kling') {
      return [{
        ...base,
        category: 'tops' as const,
        clothDescription: 'upper and lower garments from reference photo',
      }];
    }
    return (['tops', 'bottoms'] as const).map((category) => ({
      ...base,
      category,
      clothDescription:
        category === 'tops' ? 'upper body garment from reference photo' : 'lower body garment from reference photo',
    }));
  }

  return (['tops', 'bottoms'] as const)
    .map((cat): TryOnCall | undefined => {
      const id = payload.outfitItemIds?.[cat];
      const item = id ? ALL_ITEMS.find((i) => i.category === cat && i.id === id) : undefined;
      return item
        ? { clothImage: item.imageUrl, category: cat, clothDescription: item.description }
        : undefined;
    })
    .filter((c): c is TryOnCall => Boolean(c));
}

/**
 * Dress the scene image via virtual try-on — catalog garments or an uploaded
 * outfit photo, per payload.outfitMode. Only tops/bottoms are supported by
 * try-on APIs — shoes and hats stay in the scene prompt as text. Each garment
 * call fails independently (a failed bottom keeps a successful top); the
 * result is mirrored to our storage and becomes the new preview image. If
 * nothing applies, the original scene image continues unchanged.
 */
async function tryOnOutfit(
  jobId: string,
  sceneImageUrl: string,
  payload: GeneratePayload
): Promise<string> {
  const tryOnProvider = getTryOnProvider();
  const calls = buildTryOnCalls(payload, tryOnProvider.name);
  if (calls.length === 0) return sceneImageUrl;

  await updateJob(jobId, { pipeline_step: 'outfit_tryon', progress: 32 });
  let current = sceneImageUrl;
  let applied = 0;

  for (const call of calls) {
    try {
      const { imageUrl } = await tryOnProvider.tryOn({ humanImage: current, ...call });
      current = imageUrl;
      applied++;
    } catch (err: any) {
      console.warn(`[tryon:${jobId}] ${call.category} failed, skipping:`, err.message);
    }
  }

  if (applied === 0) return sceneImageUrl;

  try {
    // Mirror into our storage — provider result URLs are ephemeral.
    const dressed = await mirrorUrl(current, `scene_dressed_${jobId}.png`, 'image/png');
    await updateJob(jobId, { preview_image_url: dressed.url });
    return dressed.url;
  } catch (err: any) {
    console.warn(`[tryon:${jobId}] mirror failed, continuing with original scene:`, err.message);
    return sceneImageUrl;
  }
}

// ── Branch: Kling Avatar (video gen + lip sync in one server-side call) ─────

async function klingAvatarBranch(
  jobId: string,
  workDir: string,
  sceneImageUrl: string,
  audioPath: string,
  motionPrompt: string
): Promise<string> {
  await updateJob(jobId, { pipeline_step: 'lip_sync', progress: 35 });

  const avatar = await generateAvatarVideo({
    imageUrl: sceneImageUrl,
    audioUrl: (await readFile(audioPath)).toString('base64'),
    prompt: `${motionPrompt}. The subject sings along to the music with natural expression and movement.`,
  });

  await updateJob(jobId, { progress: 78 });

  const avatarVideoPath = path.join(workDir, 'avatar_video.mp4');
  await downloadFile(avatar.videoUrl, avatarVideoPath);

  // Remux the ORIGINAL audio over the avatar video: lip movement is already
  // synced to this exact track, and the source file beats any re-encode.
  const finalPath = path.join(workDir, 'final.mp4');
  await ffmpegAudioMerge(avatarVideoPath, audioPath, finalPath);
  return finalPath;
}

/** Avatar API caps: audio ≤5MB. Fall back to the legacy branch when exceeded. */
async function canUseKlingAvatar(audioPath: string): Promise<boolean> {
  try {
    const s = await stat(audioPath);
    if (s.size > AVATAR_MAX_AUDIO_BYTES) {
      console.warn('[lipsync] audio exceeds Kling avatar 5MB cap — using legacy branch');
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

// ── Branch: legacy i2v + LatentSync/ffmpeg ──────────────────────────────────

async function videoThenLipsyncBranch(
  jobId: string,
  workDir: string,
  sceneImageUrl: string,
  audioPath: string,
  motionPrompt: string,
  negativePrompt: string | undefined,
  lipsyncProvider: string
): Promise<string> {
  // Kling accepts base64 (the provider coerces local paths itself), but other
  // providers fetch the URL — keep it absolute for them.
  const baseUrl = process.env.NEXT_PUBLIC_BASE_URL || '';
  const imageUrl =
    process.env.VIDEO_PROVIDER === 'eachlab' ? `${baseUrl}${sceneImageUrl}` : sceneImageUrl;

  const videoProvider = getVideoProvider();
  const videoResult = await videoProvider.generateVideo({
    imageUrl,
    prompt: motionPrompt,
    negativePrompt: negativePrompt || undefined,
    durationSeconds: 5, // current Kling models accept 3–15s
    aspectRatio: '9:16',
  });

  await updateJob(jobId, { pipeline_step: 'lip_sync', progress: 68 });

  const rawVideoPath = path.join(workDir, 'raw_video.mp4');
  await downloadFile(videoResult.videoUrl, rawVideoPath);
  await updateJob(jobId, { progress: 72 });

  const syncedVideoPath = path.join(workDir, 'synced.mp4');

  if (lipsyncProvider === 'latentsync') {
    const lipsyncScript = path.join(process.cwd(), 'tools', 'latentsync.py');
    try {
      const { stdout } = await execFileAsync(
        'python3',
        [
          lipsyncScript,
          '--video', rawVideoPath,
          '--audio', audioPath,
          '--output', syncedVideoPath,
          '--guidance-scale', '2.0',
          '--inference-steps', '20',
        ],
        { timeout: 1_800_000 } // 30 min — LatentSync is slower but higher quality
      );
      const lipsyncResult = JSON.parse(stdout.trim());
      if (!lipsyncResult.success) throw new Error(lipsyncResult.error);
      return lipsyncResult.output || syncedVideoPath;
    } catch (e: any) {
      console.warn('[lipsync] LatentSync failed, falling back to ffmpeg:', e.message);
    }
  }

  await ffmpegAudioMerge(rawVideoPath, audioPath, syncedVideoPath);
  return syncedVideoPath;
}

// ── Helpers ────────────────────────────────────────────────────────────────

/** Bring a URL or local /api/uploads path (relative or absolute) to a file on disk. */
async function materialize(urlOrPath: string, dest: string): Promise<void> {
  const uploadMatch = urlOrPath.match(/\/api\/uploads\/([a-z0-9-]+)(?:$|\?)/i);
  if (uploadMatch) {
    const stored = await readStoredFile(uploadMatch[1]);
    if (!stored) throw new Error(`Stored file not found: ${urlOrPath}`);
    await writeFile(dest, stored.buffer);
    return;
  }
  await downloadFile(urlOrPath, dest);
}

function buildScenePrompt(
  shot: Shot | undefined,
  shotStyle: string,
  creativePrompt?: string,
  outfitDescription?: string,
  wantsFullBody = false
): string {
  // Keywords like "portrait" / "intimate" / "close" steer the model toward
  // face crops — drop them when the frame must show the outfit.
  const FRAMING_BIAS = /portrait|intimate|close/i;
  const keywords = wantsFullBody
    ? (shot?.keywords ?? []).filter((k) => !FRAMING_BIAS.test(k))
    : shot?.keywords ?? [];

  const sceneDesc = shot ? `${shot.name} — ${keywords.slice(0, 8).join(', ')}` : shotStyle;
  const parts = [`Music video scene: ${sceneDesc}`];
  if (wantsFullBody) {
    parts.push(
      'Wide full-body shot: the subject standing, whole body visible from head to shoes, facing the camera, clothing fully in frame and unobstructed'
    );
  }
  if (outfitDescription) parts.push(`Artist outfit: ${outfitDescription}`);
  if (creativePrompt) parts.push(creativePrompt);
  parts.push('Cinematic quality, professional lighting, 4K, vertical format.');
  return parts.join('. ');
}

async function ffmpegAudioMerge(
  videoPath: string,
  audioPath: string,
  outputPath: string
): Promise<void> {
  await execFileAsync(
    FFMPEG,
    [
      '-y',
      '-i', videoPath,
      '-i', audioPath,
      '-map', '0:v:0',
      '-map', '1:a:0',
      '-c:v', 'copy',
      '-c:a', 'aac',
      '-shortest',
      outputPath,
    ],
    { timeout: 120_000 }
  );
}
