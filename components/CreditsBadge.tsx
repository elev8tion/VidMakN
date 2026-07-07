'use client';
/**
 * Small pill showing remaining Kling resource-pack units, with expiry
 * warning when a pack has under 7 days left. Data from /api/account/credits.
 */
import { useEffect, useState } from 'react';
import { Zap } from 'lucide-react';

interface Pack {
  name: string;
  remaining: number;
  total: number;
  expiresAt: number;
  status: string;
}

export function CreditsBadge() {
  const [packs, setPacks] = useState<Pack[] | null>(null);

  useEffect(() => {
    fetch('/api/account/credits')
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => setPacks(d?.packs ?? null))
      .catch(() => setPacks(null));
  }, []);

  if (!packs?.length) return null;

  const online = packs.filter((p) => p.status === 'online');
  if (!online.length) return null;

  const totalRemaining = online.reduce((s, p) => s + p.remaining, 0);
  const soonestExpiry = Math.min(...online.map((p) => p.expiresAt));
  const daysLeft = Math.max(0, Math.round((soonestExpiry - Date.now()) / 86_400_000));
  const expiringSoon = daysLeft <= 7;

  return (
    <span
      title={online
        .map((p) => `${p.name}: ${p.remaining}/${p.total} units`)
        .join('\n')}
      className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-medium ${
        expiringSoon ? 'bg-amber-50 text-amber-700' : 'bg-gray-100 text-gray-600'
      }`}
    >
      <Zap size={12} />
      {Math.round(totalRemaining).toLocaleString()} units
      {expiringSoon && ` · ${daysLeft}d left`}
    </span>
  );
}
