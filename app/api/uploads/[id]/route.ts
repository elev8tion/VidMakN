import { NextRequest, NextResponse } from 'next/server';
import { readStoredFile } from '@/lib/providers/storage';

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;

  const stored = await readStoredFile(id);
  if (!stored) return new NextResponse('Not found', { status: 404 });

  return new NextResponse(new Uint8Array(stored.buffer), {
    headers: {
      'Content-Type': stored.meta.content_type || 'application/octet-stream',
      'Cache-Control': 'public, max-age=31536000, immutable',
    },
  });
}
