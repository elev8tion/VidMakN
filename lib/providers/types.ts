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
  /**
   * Driving frame — the generated scene image. May be a public URL, a local
   * read-back path (/api/uploads/{id}), or raw base64; providers that accept
   * inline data (Kling) coerce local paths to base64 themselves.
   */
  imageUrl: string;
  prompt: string;
  durationSeconds?: number;
  aspectRatio?: string;
  negativePrompt?: string;
  /** Optional end-frame image — same accepted forms as imageUrl. Enables smooth clip-to-clip transitions. */
  imageTailUrl?: string;
  /** Multi-shot storyboard (up to 6 shots, v3 models). When set, overrides `prompt` per shot. */
  shots?: Array<{ prompt: string; durationSeconds: number }>;
}

export interface VideoGenResult {
  videoUrl: string;
  posterUrl?: string;
}

export interface VideoGenProvider {
  readonly name: string;
  generateVideo(input: VideoGenInput): Promise<VideoGenResult>;
}

// ── Virtual try-on ──────────────────────────────────────────────────────────

export interface TryOnInput {
  /** Person image — URL, local /api/uploads path, or base64. */
  humanImage: string;
  /** Garment image (product / white background) — same accepted forms. */
  clothImage: string;
  /** Garment slot — providers that support it (FASHN) get better results than auto-detect. */
  category?: 'tops' | 'bottoms';
  /** Text description of the garment — used by providers that want it (IDM-VTON). */
  clothDescription?: string;
  /** How the garment is photographed: worn by a person (`model`) or product shot (`flat-lay`). Used by FASHN; ignored by Kling (combo-image rules handled in pipeline). */
  clothPhotoType?: 'auto' | 'model' | 'flat-lay';
}

export interface TryOnResult {
  imageUrl: string;
}

export interface TryOnProvider {
  readonly name: string;
  tryOn(input: TryOnInput): Promise<TryOnResult>;
}
