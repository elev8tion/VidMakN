import { readStoredFile } from './storage';

/** Inline local /api/uploads paths as data URIs — fal can't fetch localhost. */
export async function toFalMedia(ref: string): Promise<string> {
  const uploadMatch = ref.match(/\/api\/uploads\/([a-z0-9-]+)(?:$|\?)/i);
  if (uploadMatch) {
    const stored = await readStoredFile(uploadMatch[1]);
    if (!stored) throw new Error(`Local upload not found for fal input: ${ref}`);
    return `data:${stored.meta.content_type};base64,${stored.buffer.toString('base64')}`;
  }
  return ref;
}