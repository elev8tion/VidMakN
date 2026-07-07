/**
 * Kling AI Avatar provider — replaces the local LatentSync lip-sync step.
 *
 * Takes the scene image + the audio track and returns a talking/singing
 * avatar video with motion and lip-sync in ONE server-side call. This
 * collapses what the pipeline used to do in three steps (image→video,
 * download, LatentSync subprocess) and removes the Python env + model
 * checkpoints dependency entirely.
 *
 * Endpoint: POST /v1/videos/avatar/image2video
 *   image      — face/scene image (base64 or URL)
 *   sound_file — audio (base64 or URL; mp3/wav/m4a/aac, ≤5MB, 2–300s)
 *   prompt     — avatar actions, emotion, camera movement
 *   mode       — std (720p) / pro (1080p)
 *
 * Docs: ~/doc-kbs/kling-api-docs/source/02-video/07-avatar.md
 */

import { klingSubmit, klingPoll, toKlingMedia } from './klingCore';

const CREATE_PATH = '/v1/videos/avatar/image2video';

export interface AvatarGenInput {
  /** Scene/face image — URL, local /api/uploads path, or base64. */
  imageUrl: string;
  /** Audio the avatar performs to — URL, local /api/uploads path, or base64. */
  audioUrl: string;
  /** Actions, emotion, camera movement. */
  prompt?: string;
}

export interface AvatarGenResult {
  videoUrl: string;
  posterUrl?: string;
}

export async function generateAvatarVideo(input: AvatarGenInput): Promise<AvatarGenResult> {
  const body: Record<string, unknown> = {
    image: await toKlingMedia(input.imageUrl),
    sound_file: await toKlingMedia(input.audioUrl),
    mode: process.env.KLING_VIDEO_MODE || 'pro',
  };
  if (input.prompt) body.prompt = input.prompt;

  const taskId = await klingSubmit({ path: CREATE_PATH, body });
  const result = await klingPoll(CREATE_PATH, taskId);

  const video = result.videos?.[0];
  if (!video?.url) throw new Error('Kling avatar succeeded but no video URL');

  return { videoUrl: video.url, posterUrl: video.cover_image_url };
}
