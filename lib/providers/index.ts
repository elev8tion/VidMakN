/**
 * Provider factory — selected via env vars.
 *
 *   IMAGE_PROVIDER=fal | kling | eachlab   (default: fal)
 *   VIDEO_PROVIDER=kling | eachlab         (default: kling)
 */

import type { ImageGenProvider, VideoGenProvider } from './types';
import { FalImageProvider } from './falImage';
import { KlingVideoProvider } from './klingVideo';
import { KlingImageProvider } from './klingImage';
import { EachlabImageProvider, EachlabVideoProvider } from './eachlab';

export function getImageProvider(): ImageGenProvider {
  switch (process.env.IMAGE_PROVIDER) {
    case 'eachlab':
      return new EachlabImageProvider();
    case 'kling':
      return new KlingImageProvider();
    case 'fal':
    case undefined:
    case '':
      return new FalImageProvider();
    default:
      throw new Error(
        `Unknown IMAGE_PROVIDER "${process.env.IMAGE_PROVIDER}". Use: fal | kling | eachlab`
      );
  }
}

export function getVideoProvider(): VideoGenProvider {
  switch (process.env.VIDEO_PROVIDER) {
    case 'eachlab':
      return new EachlabVideoProvider();
    case 'kling':
    case undefined:
    case '':
      return new KlingVideoProvider();
    default:
      throw new Error(
        `Unknown VIDEO_PROVIDER "${process.env.VIDEO_PROVIDER}". Use: kling | eachlab`
      );
  }
}

export type { ImageGenProvider, VideoGenProvider, ImageGenInput, VideoGenInput } from './types';
