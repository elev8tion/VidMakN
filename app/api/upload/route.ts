import { NextRequest, NextResponse } from 'next/server';
import { convertHeicToJpeg, isHeic } from '@/lib/heic';
import { uploadBuffer } from '@/lib/providers/storage';

export async function POST(req: NextRequest) {
  const form = await req.formData();
  const file = form.get('file') as File | null;
  if (!file) return NextResponse.json({ error: 'No file' }, { status: 400 });

  const raw = Buffer.from(await file.arrayBuffer());
  let filename = file.name;
  let mimetype = file.type || 'application/octet-stream';
  let toStore = raw;

  if (isHeic(filename, mimetype)) {
    try {
      const converted = await convertHeicToJpeg(raw, filename);
      toStore = Buffer.from(converted.buffer);
      filename = converted.filename;
      mimetype = converted.mimetype;
    } catch (e: unknown) {
      const message = e instanceof Error ? e.message : 'HEIC conversion failed';
      return NextResponse.json({ error: message }, { status: 400 });
    }
  }

  const stored = await uploadBuffer(toStore, filename, mimetype);
  return NextResponse.json({ url: `${req.nextUrl.origin}${stored.url}` });
}