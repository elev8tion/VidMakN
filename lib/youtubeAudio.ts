import { execFile } from 'child_process';
import { mkdtemp, readFile, rm } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';
import { promisify } from 'util';

const execFileAsync = promisify(execFile);

const YT_HOST = /(?:youtube\.com|youtu\.be)/i;

export function isYouTubeUrl(url: string): boolean {
  try {
    return YT_HOST.test(new URL(url).hostname);
  } catch {
    return false;
  }
}

/** Download the first 60 seconds of audio from a YouTube URL via yt-dlp. */
export async function downloadYouTubeAudio(url: string): Promise<{
  buffer: Buffer;
  filename: string;
  mimetype: string;
}> {
  if (!isYouTubeUrl(url)) throw new Error('Invalid YouTube URL');

  const tmp = await mkdtemp(join(tmpdir(), 'yt-audio-'));
  const outTemplate = join(tmp, 'audio.%(ext)s');
  try {
    await execFileAsync(
      'yt-dlp',
      [
        '-x',
        '--audio-format', 'm4a',
        '--download-sections', '*0-60',
        '-o', outTemplate,
        '--no-playlist',
        url,
      ],
      { timeout: 180_000 }
    );
    const m4a = await readFile(join(tmp, 'audio.m4a'));
    return { buffer: m4a, filename: 'youtube-audio.m4a', mimetype: 'audio/mp4' };
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : String(e);
    if (/yt-dlp|ENOENT/i.test(msg)) {
      throw new Error('YouTube download unavailable — install yt-dlp or upload an audio file instead');
    }
    throw new Error(`YouTube download failed: ${msg}`);
  } finally {
    await rm(tmp, { recursive: true, force: true }).catch(() => {});
  }
}