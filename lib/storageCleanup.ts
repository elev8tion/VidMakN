import { pruneJobs } from './jobStore';
import { pruneUploads } from './providers/storage';

const PRUNE_INTERVAL_MS = Number(process.env.STORAGE_PRUNE_INTERVAL_MS) || 60 * 60 * 1000;
const MAX_AGE_MS = Number(process.env.STORAGE_MAX_AGE_MS) || 7 * 24 * 60 * 60 * 1000;

let lastPruneAt = 0;
let pruneInFlight: Promise<void> | null = null;

/** Hourly best-effort sweep of stale `.jobs/` and `.uploads/` entries. */
export function maybePruneStorage(): void {
  const now = Date.now();
  if (now - lastPruneAt < PRUNE_INTERVAL_MS) return;
  if (pruneInFlight) return;

  lastPruneAt = now;
  pruneInFlight = (async () => {
    const [jobs, uploads] = await Promise.all([
      pruneJobs(MAX_AGE_MS),
      pruneUploads(MAX_AGE_MS),
    ]);
    if (jobs > 0 || uploads > 0) {
      console.info(`[storage] pruned ${jobs} job(s), ${uploads} upload(s) older than ${MAX_AGE_MS}ms`);
    }
  })().finally(() => {
    pruneInFlight = null;
  });
}