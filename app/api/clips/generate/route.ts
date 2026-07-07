import { NextRequest, NextResponse } from 'next/server';
import { randomUUID } from 'crypto';
import { createJob } from '@/lib/jobStore';
import { runPipeline } from '@/lib/pipeline';
import { maybePruneStorage } from '@/lib/storageCleanup';
import type { GeneratePayload } from '@/lib/types';

export async function POST(req: NextRequest) {
  const payload: GeneratePayload = await req.json();

  const { photoUrls, audioUrl, shotStyle } = payload;
  if (!photoUrls?.length) {
    return NextResponse.json({ error: 'photoUrls required' }, { status: 400 });
  }
  if (!audioUrl) {
    return NextResponse.json({ error: 'audioUrl required' }, { status: 400 });
  }
  if (!shotStyle) {
    return NextResponse.json({ error: 'shotStyle required' }, { status: 400 });
  }

  maybePruneStorage();

  const jobId = randomUUID();
  createJob(jobId);

  // Fire and forget — client polls /api/clips/[id]
  runPipeline(jobId, payload).catch((e) =>
    console.error(`[pipeline] uncaught error for job ${jobId}:`, e)
  );

  return NextResponse.json({ id: jobId, status: 'pending' }, { status: 202 });
}
