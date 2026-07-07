import { NextRequest, NextResponse } from 'next/server';
import { convertHeicToJpeg, isHeic } from '@/lib/heic';
import { uploadBuffer } from '@/lib/providers/storage';

export async function POST(req: NextRequest) {
  const form = await req.formData();
  const file = form.get('file') as File | null;
  if (!file) return NextResponse.json({ error: 'No file' }, { status: 400 });

  const sessionToken = process.env.GENERATION_SESSION_TOKEN;
  const apiBase = process.env.GENERATION_API_BASE;

  // Prefer remote generation backend when configured.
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

  if (!isHeic(file.name, file.type)) {
    const bytes = await file.arrayBuffer();
    const stored = await uploadBuffer(Buffer.from(bytes), file.name, file.type || 'image/jpeg');
    return NextResponse.json({ url: `${req.nextUrl.origin}${stored.url}` });
  }

  try {
    const bytes = await file.arrayBuffer();
    const converted = await convertHeicToJpeg(Buffer.from(bytes), file.name);
    const stored = await uploadBuffer(converted.buffer, converted.filename, converted.mimetype);
    return NextResponse.json({ url: `${req.nextUrl.origin}${stored.url}` });
  } catch (e: unknown) {
    const message = e instanceof Error ? e.message : 'HEIC conversion failed';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}