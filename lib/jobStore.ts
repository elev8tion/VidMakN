import type { ClipStatus, PipelineStep } from './types';
import { mkdir, readFile, writeFile, readdir, unlink } from 'fs/promises';
import { join } from 'path';

export interface Job {
  id: string;
  status: ClipStatus;
  pipeline_step: PipelineStep | null;
  progress: number;
  output_url: string | null;
  preview_image_url: string | null;
  error_message: string | null;
  created_at: number;
  updated_at: number;
}

// File-backed store: each job is a JSON file under .jobs/{id}.json.
// In-memory Map is dev-only-fragile in Next.js (each route gets its own
// module instance), so we persist to disk so both routes share one truth.
// Add `.jobs/` to .gitignore.
const JOBS_DIR = join(process.cwd(), '.jobs');

async function ensureDir(): Promise<void> {
  await mkdir(JOBS_DIR, { recursive: true });
}

function jobPath(id: string): string {
  // id is a uuid from randomUUID(); sanitize defensively anyway.
  const safe = id.replace(/[^a-z0-9-]/gi, '');
  return join(JOBS_DIR, `${safe}.json`);
}

export async function createJob(id: string): Promise<Job> {
  const job: Job = {
    id,
    status: 'pending',
    pipeline_step: null,
    progress: 0,
    output_url: null,
    preview_image_url: null,
    error_message: null,
    created_at: Date.now(),
    updated_at: Date.now(),
  };
  await ensureDir();
  await writeFile(jobPath(id), JSON.stringify(job));
  return job;
}

export async function getJob(id: string): Promise<Job | undefined> {
  try {
    const raw = await readFile(jobPath(id), 'utf8');
    return JSON.parse(raw) as Job;
  } catch {
    return undefined;
  }
}

export async function updateJob(id: string, patch: Partial<Job>): Promise<Job | undefined> {
  const job = await getJob(id);
  if (!job) return undefined;
  Object.assign(job, patch, { updated_at: Date.now() });
  await writeFile(jobPath(id), JSON.stringify(job));
  return job;
}

export async function deleteJob(id: string): Promise<void> {
  try {
    await unlink(jobPath(id));
  } catch {}
}

/** Best-effort cleanup of jobs older than maxAgeMs. Optional — call periodically. */
export async function pruneJobs(maxAgeMs: number): Promise<number> {
  try {
    const files = await readdir(JOBS_DIR);
    const now = Date.now();
    let removed = 0;
    for (const f of files) {
      if (!f.endsWith('.json')) continue;
      try {
        const raw = await readFile(join(JOBS_DIR, f), 'utf8');
        const job = JSON.parse(raw) as Job;
        if (now - job.updated_at > maxAgeMs) {
          await unlink(join(JOBS_DIR, f));
          removed++;
        }
      } catch {}
    }
    return removed;
  } catch {
    return 0;
  }
}
