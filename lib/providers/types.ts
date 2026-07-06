/**
 * Provider interfaces for the AI generation pipeline.
 *
 * Every image/video provider implements one of these. The pipeline is
 * written against the interface, so swapping providers is a single env var:
 *   IMAGE_PROVIDER=fal | eachlab
 *   VIDEO_PROVIDER=kling | eachlab
 */

export type AspectRatio = 'portrait' | 'square' | 'landscape';

// ── Image generation ────────────────────────────────────────────────────────

export interface ImageGenInput {
  prompt: string;
  aspectRatio: AspectRatio;
  /** User's face photos — passed to providers that support reference images for consistency. */
  referenceImageUrls?: string[];
}

export interface ImageGenResult {
  /** Public URL of the generated image. */
  imageUrl: string;
  /** Raw image bytes, if the provider returns inline data instead of a URL. */
  imageB64?: string;
}

export interface ImageGenProvider {
  readonly name: string;
  generateImage(input: ImageGenInput): Promise<ImageGenResult>;
}

// ── Video generation ────────────────────────────────────────────────────────

export interface VideoGenInput {
  /** Driving frame — the generated scene image. */
  imageUrl: string;
  prompt: string;
  durationSeconds?: number;
  aspectRatio?: string;
  negativePrompt?: string;
}

export interface VideoGenResult {
  videoUrl: string;
  posterUrl?: string;
}

export interface VideoGenProvider {
  readonly name: string;
  generateVideo(input: VideoGenInput): Promise<VideoGenResult>;
}
