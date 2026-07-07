import { NextRequest, NextResponse } from 'next/server';
import { uploadBuffer } from '@/lib/providers/storage';
import { downloadYouTubeAudio } from '@/lib/youtubeAudio';

export async function POST(req: NextRequest) {
  const body = await req.json();
  const url = body?.url as string | undefined;
  if (!url) return NextResponse.json({ error: 'Missing url' }, { status: 400 });

  const sessionToken = process.env.GENERATION_SESSION_TOKEN;
  const apiBase = process.env.GENERATION_API_BASE;

  // Prefer remote generation backend when configured.
  if (sessionToken && apiBase) {
    const res = await fetch(`${apiBase}/api/audio/youtube`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${sessionToken}`,
      },
      body: JSON.stringify(body),
    });
    const data = await res.json();
    return NextResponse.json(data, { status: res.status });
  }

  try {
    const audio = await downloadYouTubeAudio(url);
    const stored = await uploadBuffer(audio.buffer, audio.filename, audio.mimetype);
    return NextResponse.json({
      audioUrl: `${req.nextUrl.origin}${stored.url}`,
    });
  } catch (e: unknown) {
    const message = e instanceof Error ? e.message : 'YouTube fetch failed';
    return NextResponse.json({ error: message }, { status: 502 });
  }
}