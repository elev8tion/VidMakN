# VidMakN

AI music video generator. Pick a scene, upload your photos and audio, get a
lip-synced vertical video back.

## Stack

- **Next.js 14** (App Router) + TypeScript
- **Tailwind CSS** + Framer Motion
- **Kling AI** end-to-end (default): scene images, video, and Avatar lip-sync —
  one key, one bill, no Python env
- **fal.ai** (FLUX) — optional alternative for scene-image generation
- **LatentSync** — optional local lip-sync alternative (Python)
- **Local disk** (`.uploads/`) for file storage — swappable for S3/R2/Vercel Blob

## Setup

```bash
cp .env.local.example .env.local   # fill in your provider keys
npm install
npm run dev
```

Open http://localhost:3000

### Environment variables

See `.env.local.example` for the full list. The essentials:

| Variable | Purpose |
|---|---|
| `IMAGE_PROVIDER` | `kling` (default in this repo), `fal`, or `eachlab` |
| `VIDEO_PROVIDER` | `kling` (default) or `eachlab` |
| `LIPSYNC_PROVIDER` | `kling` (Avatar API, default), `latentsync`, or `ffmpeg` |
| `KLING_API_KEY` | Kling API key — covers image + video + avatar + account |
| `KLING_VIDEO_MODE` | `std` (720p) or `pro` (1080p, default) |
| `FAL_KEY` | fal.ai key (`id:secret`) — only if `IMAGE_PROVIDER=fal` |

### Lip sync

Default is Kling's Avatar API: the scene image + audio go to
`/v1/videos/avatar/image2video`, which returns a lip-synced performance video
in one server-side call — no local models. The original audio track is then
remuxed over the result for full fidelity.

Alternatives via `LIPSYNC_PROVIDER`:
- `latentsync` — local Python lip-sync (needs `bash tools/setup_latentsync.sh`);
  falls back to ffmpeg merge on failure. Also used automatically if the audio
  exceeds Kling's 5MB avatar cap.
- `ffmpeg` — plain audio merge, no mouth movement.

## Pages

| Route | Description |
|---|---|
| `/` | Homepage — hero, before/after compare, popular scenes, FAQ |
| `/shots` | Browse all scenes with search + tag filter |
| `/create` | Full 6-step generation flow |
| `/create?scene={id}` | Pre-select a scene and jump straight to the flow |

## Create flow

1. **Photos** — drag-drop up to 5 selfies
2. **Audio** — upload MP3/WAV or paste a YouTube URL
3. **Scene** — pick from 101 scenes (searchable)
4. **Outfit** — optional: tops, bottoms, shoes, hats; 3 presets
5. **Lyrics** — optional overlay with 15 fonts, position, case, blend mode
6. **Generate** — submits job, polls every 5s, shows per-step progress

## API routes

| Route | Description |
|---|---|
| `POST /api/clips/generate` | Submit generation job |
| `GET /api/clips/[id]` | Poll clip status |
| `POST /api/upload` | Upload photo/audio to storage |
| `POST /api/audio/youtube` | Fetch audio from YouTube URL |
| `POST /api/convert-heic` | Convert HEIC photos |
| `GET /api/uploads/[id]` | Read back a stored file |
| `GET /api/account/credits` | Remaining Kling resource-pack units (shown as a badge on /create) |

## Architecture

Provider-agnostic generation pipeline — image and video gen are swappable via
env vars without touching code:

```
lib/
├── providers/          # Kling / fal / EachLab behind one interface each
│   ├── types.ts        #   ImageGenProvider + VideoGenProvider
│   ├── index.ts        #   factory: getImageProvider() / getVideoProvider()
│   ├── klingCore.ts    #   shared Kling auth, submit (1303 retry), poll, base64 coercion
│   ├── klingImage.ts   #   image gen (kling-v3; kling-v1-5 face reference w/ photos)
│   ├── klingVideo.ts   #   image2video (base64 input, mode pro, end-frame, multi-shot)
│   ├── klingAvatar.ts  #   avatar image2video — lip-synced performance in one call
│   ├── falImage.ts     #   FLUX (sync API, ref-image support)
│   ├── eachlab.ts      #   aggregator fallback
│   ├── storage.ts      #   local disk (.uploads/) upload adapter
│   └── http.ts         #   pollUntil, downloadFile, sleep
├── pipeline.ts         # async flow, branches on LIPSYNC_PROVIDER
├── jobStore.ts         # file-backed (.jobs/{id}.json)
└── data/               # scenes, outfits, lyrics catalogs
```

To add a new provider: implement the interface in one file, add a case to
`lib/providers/index.ts`. No other code changes needed.

### Kling capabilities wired but not yet in the UI

- **Multi-shot storyboards** — `VideoGenInput.shots[]` (up to 6 scenes with
  continuity, kling-v3). A "storyboard mode" on /create could map verses to shots.
- **End-frame control** — `VideoGenInput.imageTailUrl` for smooth clip-to-clip
  transitions (shot N's last frame = shot N+1's first).
- **Element library** (same character across all clips without per-image face
  refs) — Kling supports it on v3-omni, but the element-management API schema
  isn't in the local docs yet; face reference via kling-v1-5 covers the need
  for now.
