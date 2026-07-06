/**
 * Generation pipeline — runs asynchronously after the route returns the jobId.
 *
 * Provider-agnostic: image/video gen go through the provider interfaces,
 * selected at runtime by IMAGE_PROVIDER / VIDEO_PROVIDER env vars.
 *
 * Steps:
 *   1. Generate scene image            (image provider)   0 → 30%
 *   2. Generate video from that image  (video provider)   30 → 68%
 *   3. Download raw video + audio                          68 → 72%
 *   4. Lip sync via LatentSync (Python)                    72 → 88%
 *      ↳ falls back to ffmpeg audio merge if LatentSync unavailable
 *   5. Upload final video to storage                       88 → 100%
 */

import { execFile } from 'child_process';
import { promisify } from 'util';
import { mkdtemp, readFile, rm } from 'fs/promises';
import { tmpdir } from 'os';
import path from 'path';

import { updateJob } from './jobStore';
import type { GeneratePayload } from './types';
import { getImageProvider, getVideoProvider } from './providers';
import { downloadFile } from './providers/http';
import { uploadBuffer, mirrorUrl } from './providers/storage';

const execFileAsync = promisify(execFile);

export async function runPipeline(jobId: string, payload: GeneratePayload): Promise<void> {
  const workDir = await mkdtemp(path.join(tmpdir(), `ve-${jobId}-`));

  try {
    const { photoUrls, audioUrl, shotStyle, creativePrompt, customOutfitDescription } = payload;
    const scenePrompt = buildScenePrompt(shotStyle, creativePrompt, customOutfitDescription);

    // ── Step 1: generate scene image ──────────────────────────────────────
    await updateJob(jobId, { pipeline_step: 'face_swap', progress: 5 });

    const imageProvider = getImageProvider();
    const imageResult = await imageProvider.generateImage({
      prompt: scenePrompt,
      aspectRatio: 'portrait',
      referenceImageUrls: photoUrls,
    });

    // Mirror the generated image into our storage so we control the URL.
    // (fal/Kling URLs are public but ephemeral; NCB gives a stable read-back path.)
    await updateJob(jobId, { pipeline_step: 'video_gen', progress: 25 });
    const sceneImage = await mirrorUrl(imageResult.imageUrl, `scene_${jobId}.png`, 'image/png');
    await updateJob(jobId, { preview_image_url: sceneImage.url, progress: 30 });

    // ── Step 2: generate video from the scene image ───────────────────────
    const videoProvider = getVideoProvider();
    const videoResult = await videoProvider.generateVideo({
      imageUrl: sceneImage.url,
      prompt: scenePrompt,
      durationSeconds: 8,
      aspectRatio: '9:16',
    });

    await updateJob(jobId, { pipeline_step: 'lip_sync', progress: 68 });

    // ── Step 3: download raw video + audio locally ────────────────────────
    const rawVideoPath = path.join(workDir, 'raw_video.mp4');
    const audioPath = path.join(workDir, 'audio.mp3');
    await Promise.all([
      downloadFile(videoResult.videoUrl, rawVideoPath),
      downloadFile(audioUrl, audioPath),
    ]);

    await updateJob(jobId, { progress: 72 });

    // ── Step 4: lip sync via LatentSync (Python subprocess) ───────────────
    const syncedVideoPath = path.join(workDir, 'synced.mp4');
    const lipsyncScript = path.join(process.cwd(), 'tools', 'latentsync.py');

    let finalVideoPath = syncedVideoPath;
    try {
      const { stdout } = await execFileAsync('python3', [
        lipsyncScript,
        '--video', rawVideoPath,
        '--audio', audioPath,
        '--output', syncedVideoPath,
        '--guidance-scale', '2.0',
        '--inference-steps', '20',
      ], { timeout: 1_800_000 }); // 30 min — LatentSync is slower but higher quality

      const lipsyncResult = JSON.parse(stdout.trim());
      if (!lipsyncResult.success) throw new Error(lipsyncResult.error);
      finalVideoPath = lipsyncResult.output || syncedVideoPath;
    } catch (e: any) {
      // Fall back to ffmpeg audio merge if LatentSync isn't set up or fails.
      console.warn('[lipsync] LatentSync failed, falling back to ffmpeg:', e.message);
      await ffmpegAudioMerge(rawVideoPath, audioPath, syncedVideoPath);
    }

    // ── Step 5: upload final video to storage ─────────────────────────────
    await updateJob(jobId, { pipeline_step: 'audio_merge', progress: 88 });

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

// ── Helpers ────────────────────────────────────────────────────────────────

function buildScenePrompt(
  shotStyle: string,
  creativePrompt?: string,
  outfitDescription?: string
): string {
  const parts = [`Music video scene: ${shotStyle}`];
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
  await execFileAsync('/opt/homebrew/bin/ffmpeg', [
    '-y',
    '-i', videoPath,
    '-i', audioPath,
    '-c:v', 'copy',
    '-c:a', 'aac',
    '-shortest',
    outputPath,
  ], { timeout: 120_000 });
}
