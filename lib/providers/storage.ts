/**
 * Storage adapter — uploads files to NoCodeBackend and returns the read-back URL.
 *
 * Extracted from the inline NCB upload logic that was duplicated in the pipeline.
 * Swap to S3/R2 by editing this one file.
 */

const NCB_API = process.env.NCB_API_URL!;
const NCB_INSTANCE = process.env.NCB_INSTANCE!;
const NCB_SECRET_KEY = process.env.NCB_SECRET_KEY!;

export interface StoredFile {
  id: string;
  /** Read-back path — served by /api/uploads/[id]. */
  url: string;
}

/** Upload a Buffer to NCB. Returns the `/api/uploads/{id}` path. */
export async function uploadBuffer(
  buffer: Buffer,
  filename: string,
  mimetype: string
): Promise<StoredFile> {
  const base64 = buffer.toString('base64');

  const res = await fetch(`${NCB_API}/create/uploads?Instance=${NCB_INSTANCE}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-secret-key': NCB_SECRET_KEY,
    },
    body: JSON.stringify({
      file: base64,
      filename,
      mimetype,
    }),
  });

  if (!res.ok) {
    throw new Error(`NCB upload failed (${res.status}): ${await res.text()}`);
  }

  const data = await res.json();
  const id = data?.id ?? data?.data?.id;
  if (!id) throw new Error('NCB upload returned no id');

  return { id, url: `/api/uploads/${id}` };
}

/** Fetch a URL, then upload the bytes. Useful when a provider returns a hosted URL we want to mirror. */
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
