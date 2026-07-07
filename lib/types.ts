export type SceneTag = 'music' | 'urban' | 'nature' | 'vehicles';

export interface Shot {
  id: string;
  name: string;
  tag: SceneTag;
  thumb: string;
  keywords: string[];
  motionPrompt: string;
  negativePrompt: string;
  popular?: boolean;
}

export type ClipStatus = 'pending' | 'processing' | 'completed' | 'preview' | 'failed';

export type PipelineStep =
  | 'image_gen'
  | 'outfit_tryon'
  | 'video_gen'
  | 'lip_sync'
  | 'finalize'
  | 'done';

export interface GeneratePayload {
  photoUrls: string[];
  audioUrl: string;
  shotStyle: string;
  includeLyrics: boolean;
  lyricsFont: string;
  lyricsCase: 'uppercase' | 'lowercase' | 'capitalize' | 'none';
  lyricsPosition: 'top' | 'center' | 'bottom';
  lyricsDifference: boolean;
  creativePrompt?: string;
  customOutfitDescription?: string;
  outfitTier?: string;
  outfitItemIds?: Record<string, string>;
  /**
   * none    — leave the scene's outfit alone (no try-on)
   * catalog — apply selected catalog garments (default)
   * photo   — transfer the outfit from an uploaded full-body photo
   */
  outfitMode?: 'none' | 'catalog' | 'photo';
  /** Full-body photo of a person wearing the outfit to transfer (outfitMode=photo). */
  outfitPhotoUrl?: string;
}

export interface ClipStatusResponse {
  status: ClipStatus;
  pipeline_step: PipelineStep | null;
  progress: number;
  queue_position: number | null;
  output_url: string | null;
  preview_image_url: string | null;
  error_message: string | null;
}

export interface OutfitSelection {
  tops?: string;
  bottoms?: string;
  shoes?: string;
  hats?: string;
}
