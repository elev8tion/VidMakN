import { NextRequest, NextResponse } from 'next/server';
import { uploadBuffer } from '@/lib/providers/storage';

export async function POST(req: NextRequest) {
  const form = await req.formData();
  const file = form.get('file') as File | null;
  if (!file) return NextResponse.json({ error: 'No file' }, { status: 400 });

  const bytes = await file.arrayBuffer();
  const stored = await uploadBuffer(Buffer.from(bytes), file.name, file.type);

  return NextResponse.json({ url: `${req.nextUrl.origin}${stored.url}` });
}
