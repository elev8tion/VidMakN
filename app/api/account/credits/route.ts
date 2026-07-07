/**
 * GET /api/account/credits — remaining Kling resource-pack units.
 *
 * Proxies Kling's GET /account/costs (the documented /common-api/
 * get-account-credits and /v1/account/usage endpoints 404 on the
 * international platform; /account/costs is what actually works).
 */

import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

const API_BASE = process.env.KLING_API_BASE || 'https://api-singapore.klingai.com';

interface ResourcePack {
  name: string;
  remaining: number;
  total: number;
  expiresAt: number;
  status: string;
}

export async function GET() {
  const apiKey = process.env.KLING_API_KEY;
  if (!apiKey) {
    return NextResponse.json({ error: 'KLING_API_KEY not set' }, { status: 500 });
  }

  const end = Date.now();
  const start = end - 30 * 24 * 3600 * 1000;

  const res = await fetch(`${API_BASE}/account/costs?start_time=${start}&end_time=${end}`, {
    headers: { Authorization: `Bearer ${apiKey}` },
    cache: 'no-store',
  });

  if (!res.ok) {
    return NextResponse.json(
      { error: `Kling account query failed (${res.status})` },
      { status: 502 }
    );
  }

  const data = await res.json();
  const packs: ResourcePack[] = (data?.data?.resource_pack_subscribe_infos || []).map(
    (p: any): ResourcePack => ({
      name: p.resource_pack_name,
      remaining: p.remaining_quantity,
      total: p.total_quantity,
      expiresAt: p.invalid_time,
      status: p.status,
    })
  );

  return NextResponse.json({ packs });
}
