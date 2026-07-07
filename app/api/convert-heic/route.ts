import { NextRequest, NextResponse } from 'next/server';
import { uploadBuffer } from '@/lib/providers/storage';

// HEIC conversion: if the generation backend supports it, proxy there.
// Otherwise fall back to uploading the raw file and letting the backend handle it.
export async function POST(req: NextRequest) {
  const form = await req.formData();
  const file = form.get('file') as File | null;
  if (!file) return NextResponse.json({ error: 'No file' }, { status: 400 });

  const sessionToken = process.env.GENERATION_SESSION_TOKEN;
  const apiBase = process.env.GENERATION_API_BASE;

  // Option A: proxy to generation backend's HEIC converter
  if (sessionToken && apiBase) {
    const proxyForm = new FormData();
    proxyForm.append('file', file);
    const res = await fetch(`${apiBase}/api/convert-heic`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${sessionToken}` },
      body: proxyForm,
    });
    const data = await res.json();
    return NextResponse.json(data, { status: res.status });
  }

  // Option B: store the raw HEIC locally and return the URL — backend may convert on its own
  const bytes = await file.arrayBuffer();
  const stored = await uploadBuffer(Buffer.from(bytes), file.name, file.type);
  return NextResponse.json({ url: `${req.nextUrl.origin}${stored.url}` });
}
