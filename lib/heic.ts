import { execFile } from 'child_process';
import { mkdtemp, readFile, rm, writeFile } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';
import { promisify } from 'util';

const execFileAsync = promisify(execFile);

const HEIC_TYPES = new Set(['image/heic', 'image/heif']);
const HEIC_EXT = /\.heic$/i;

export function isHeic(filename: string, mimetype?: string): boolean {
  if (mimetype && HEIC_TYPES.has(mimetype.toLowerCase())) return true;
  return HEIC_EXT.test(filename) || /\.heif$/i.test(filename);
}

/** Convert HEIC/HEIF bytes to JPEG using macOS sips. */
export async function convertHeicToJpeg(
  buffer: Buffer,
  filename: string
): Promise<{ buffer: Buffer; filename: string; mimetype: string }> {
  const tmp = await mkdtemp(join(tmpdir(), 'heic-'));
  const input = join(tmp, filename.replace(/[^\w.-]/g, '_') || 'input.heic');
  const output = join(tmp, 'converted.jpg');
  try {
    await writeFile(input, buffer);
    await execFileAsync('sips', ['-s', 'format', 'jpeg', input, '--out', output], {
      timeout: 60_000,
    });
    const jpeg = await readFile(output);
    const base = filename.replace(/\.[^.]+$/, '') || 'photo';
    return { buffer: jpeg, filename: `${base}.jpg`, mimetype: 'image/jpeg' };
  } finally {
    await rm(tmp, { recursive: true, force: true }).catch(() => {});
  }
}