/**
 * Provider factory — selected via env vars.
 *
 *   IMAGE_PROVIDER=fal | kling | eachlab           (default: fal)
 *   VIDEO_PROVIDER=kling | eachlab                 (default: kling)
 *   TRYON_PROVIDER=fashn | kling | idm-vton        (default: fashn)
 */

import type { ImageGenProvider, TryOnProvider, VideoGenProvider } from './types';
import { FalImageProvider } from './falImage';
import { FashnTryOnProvider } from './falTryOn';
import { KlingVideoProvider } from './klingVideo';
import { KlingImageProvider } from './klingImage';
import { KlingTryOnProvider } from './klingTryOn';
import { EachlabImageProvider, EachlabVideoProvider, IdmVtonTryOnProvider } from './eachlab';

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

export function getTryOnProvider(): TryOnProvider {
  switch (process.env.TRYON_PROVIDER) {
    case 'kling':
      return new KlingTryOnProvider();
    case 'idm-vton':
      return new IdmVtonTryOnProvider();
    case 'fashn':
    case undefined:
    case '':
      return new FashnTryOnProvider();
    default:
      throw new Error(
        `Unknown TRYON_PROVIDER "${process.env.TRYON_PROVIDER}". Use: fashn | kling | idm-vton`
      );
  }
}

export type {
  ImageGenProvider,
  VideoGenProvider,
  TryOnProvider,
  ImageGenInput,
  VideoGenInput,
  TryOnInput,
} from './types';
