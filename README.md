# VidMakN

AI music video generator. Pick a scene, upload your photos and audio, get a
lip-synced vertical video back.

## Stack

- **Next.js 14** (App Router) + TypeScript
- **Tailwind CSS** + Framer Motion
- **fal.ai** (FLUX) for scene-image generation
- **Kling AI** for image-to-video
- **LatentSync** for lip sync (local, optional — falls back to ffmpeg audio merge)
- **NoCodeBackend** for file storage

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
| `IMAGE_PROVIDER` | `fal` (default) or `eachlab` |
| `VIDEO_PROVIDER` | `kling` (default) or `eachlab` |
| `FAL_KEY` | fal.ai key (`id:secret`) |
| `KLING_ACCESS_KEY` / `KLING_SECRET_KEY` | Kling API keys |
| `NCB_*` | NoCodeBackend storage credentials |

### Lip sync (optional)

LatentSync gives true mouth-sync but needs a Python env + model checkpoints:

```bash
bash tools/setup_latentsync.sh
```

Until then, the pipeline falls back to an ffmpeg audio merge — you still get a
completed video, just without lip movement.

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

## Architecture

Provider-agnostic generation pipeline — image and video gen are swappable via
env vars without touching code:

```
lib/
├── providers/         # fal / Kling / EachLab behind one interface each
│   ├── types.ts       #   ImageGenProvider + VideoGenProvider
│   ├── index.ts       #   factory: getImageProvider() / getVideoProvider()
│   ├── falImage.ts    #   FLUX (queued API, ref-image support)
│   ├── klingVideo.ts  #   image2video (JWT + task polling)
│   ├── eachlab.ts     #   aggregator fallback
│   ├── storage.ts     #   NCB upload adapter
│   └── http.ts        #   pollUntil, downloadFile, sleep
├── pipeline.ts        # 7-step async flow, provider-agnostic
├── jobStore.ts        # file-backed (.jobs/{id}.json)
└── data/              # scenes, outfits, lyrics catalogs
```

To add a new provider: implement the interface in one file, add a case to
`lib/providers/index.ts`. No other code changes needed.
