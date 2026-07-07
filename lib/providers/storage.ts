/**
 * Storage adapter — writes files to local disk and returns the read-back URL.
 *
 * NCB was dropped: its generic table API hard-caps request bodies around
 * ~100KB, far below real photo/audio file sizes. Local disk works for dev
 * and single-instance deploys; swap to S3/R2/Vercel Blob by editing this
 * one file (same pattern as .jobs/ in lib/jobStore.ts).
 */

import { randomUUID } from 'crypto';
import { mkdir, readFile, readdir, stat, unlink, writeFile } from 'fs/promises';
import { join } from 'path';

const UPLOADS_DIR = join(process.cwd(), '.uploads');

export interface StoredFile {
  id: string;
  /** Read-back path — served by /api/uploads/[id]. */
  url: string;
}

interface UploadMeta {
  filename: string;
  content_type: string;
}

function safeId(id: string): string {
  return id.replace(/[^a-z0-9-]/gi, '');
}

async function ensureDir(): Promise<void> {
  await mkdir(UPLOADS_DIR, { recursive: true });
}

/** Write a Buffer to local disk. Returns the `/api/uploads/{id}` path. */
export async function uploadBuffer(
  buffer: Buffer,
  filename: string,
  mimetype: string
): Promise<StoredFile> {
  await ensureDir();
  const id = randomUUID();
  const meta: UploadMeta = { filename, content_type: mimetype };
  await writeFile(join(UPLOADS_DIR, `${id}.bin`), buffer);
  await writeFile(join(UPLOADS_DIR, `${id}.json`), JSON.stringify(meta));
  return { id, url: `/api/uploads/${id}` };
}

/** Read back a stored file's bytes + metadata by id. */
export async function readStoredFile(
  id: string
): Promise<{ buffer: Buffer; meta: UploadMeta } | null> {
  const safe = safeId(id);
  try {
    const [buffer, metaRaw] = await Promise.all([
      readFile(join(UPLOADS_DIR, `${safe}.bin`)),
      readFile(join(UPLOADS_DIR, `${safe}.json`), 'utf-8'),
    ]);
    return { buffer, meta: JSON.parse(metaRaw) };
  } catch {
    return null;
  }
}

/** Best-effort cleanup of uploads older than maxAgeMs (by sidecar mtime). */
export async function pruneUploads(maxAgeMs: number): Promise<number> {
  try {
    await ensureDir();
    const files = await readdir(UPLOADS_DIR);
    const now = Date.now();
    let removed = 0;
    for (const f of files) {
      if (!f.endsWith('.json')) continue;
      const id = f.slice(0, -5);
      const jsonPath = join(UPLOADS_DIR, f);
      const binPath = join(UPLOADS_DIR, `${id}.bin`);
      try {
        const { mtimeMs } = await stat(jsonPath);
        if (now - mtimeMs > maxAgeMs) {
          await unlink(jsonPath);
          await unlink(binPath).catch(() => {});
          removed++;
        }
      } catch {}
    }
    return removed;
  } catch {
    return 0;
  }
}

/** Fetch a URL, then store the bytes. Useful when a provider returns a hosted URL we want to mirror. */
export async function mirrorUrl(
  sourceUrl: string,
  filename: string,
  mimetype: string
): Promise<StoredFile> {
  const res = await fetch(sourceUrl);
  if (!res.ok) throw new Error(`Mirror source fetch failed (${res.status}): ${sourceUrl}`);
  const buffer = Buffer.from(await res.arrayBuffer());
  return uploadBuffer(buffer, filename, mimetype);
}
