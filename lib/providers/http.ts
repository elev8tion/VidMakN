/**
 * Shared HTTP helpers for providers and the pipeline.
 */

import { writeFile } from 'fs/promises';

export function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

/** Download a URL to a local path. */
export async function downloadFile(url: string, dest: string): Promise<void> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Download failed (${res.status}): ${url}`);
  const buffer = Buffer.from(await res.arrayBuffer());
  await writeFile(dest, buffer);
}

/**
 * Poll an async operation until it signals completion or times out.
 *
 * @returns the resolved value
 * @throws Error if the timeout elapses or `fn` throws
 */
export async function pollUntil<T>(opts: {
  fn: () => Promise<{ done: boolean; value?: T }>;
  intervalMs: number;
  timeoutMs: number;
  onProgress?: (attempt: number) => void;
}): Promise<T> {
  const start = Date.now();
  let attempt = 0;
  for (;;) {
    attempt++;
    const { done, value } = await opts.fn();
    if (done) {
      if (value === undefined) throw new Error('pollUntil: done but no value');
      return value;
    }
    if (opts.onProgress) opts.onProgress(attempt);
    if (Date.now() - start > opts.timeoutMs) {
      throw new Error(`Polling timed out after ${Math.round(opts.timeoutMs / 1000)}s`);
    }
    await sleep(opts.intervalMs);
  }
}
