# VidMakN — System Architecture & Engineering Reference

> Auto-generated architectural map. Grounded in the code as of the single
> `Initial commit` + uncommitted working changes (Kling migration).
> Read this before refactoring anything in `lib/` or `app/api/`.

---

## 1. At a Glance

**VidMakN** is an AI music-video generator: user uploads selfies + audio, picks
a scene, and gets back a vertical, lip-synced performance clip.

| Dimension | Choice |
|---|---|
| Framework | Next.js 14.2 (App Router) + React 18, **client components everywhere** (3 pages are all `'use client'`) |
| Language | TypeScript, `strict: true`, `@/*` path alias → repo root |
| Styling | Tailwind 3.4 + Framer Motion 11 |
| Image gen | **Kling** (default) · fal.ai FLUX · EachLab — all behind one interface |
| Video gen | **Kling** (default) · EachLab — behind one interface |
| Lip-sync | **Kling Avatar** (default, collapses video+lip-sync into one call) · LatentSync (local Python) · ffmpeg (merge-only) |
| Storage | Local disk (`.uploads/`) — swappable adapter |
| Job state | Local disk (`.jobs/{id}.json`) — file-backed, cross-route |
| Media remux | Local `ffmpeg` binary |
| Catalogs | Static TS data: 101 scenes, 146 outfit items, 15 lyric fonts |
| External deps (read-only) | Supabase CDN (scene/outfit thumbnails), Kling/fal/EachLab APIs |
| Tests / lint / CI | **None.** TypeScript is the only safety net. |

The defining design property: **the generation pipeline is written against
provider interfaces, so swapping image/video vendors is a single env var with no
code changes.** Lip-sync is *partially* abstracted (see Technical Debt #3).

---

## 2. System Architecture Map

```
┌─────────────────────────────────────────────────────────────────────────┐
│  PRESENTATION  (app/*.tsx — all client components)                       │
│   /            homepage  (hero, before/after, popular scenes, FAQ)       │
│   /shots       scene browser (search + tag filter)                       │
│   /create      6-step wizard: photos→audio→scene→outfit→lyrics→generate  │
│                polls /api/clips/[id] every 5s (≤15 min)                  │
│   components/  FloatingNav, PhonePreview, CreditsBadge, BeforeAfter…     │
└───────────────┬─────────────────────────────────────────────────────────┘
                │ FormData / fetch (browser → Next.js route handlers)
┌───────────────▼─────────────────────────────────────────────────────────┐
│  HTTP API  (app/api/*/route.ts — thin handlers)                          │
│   POST /api/upload            → storage.uploadBuffer                      │
│   POST /api/audio/youtube     → proxies GENERATION_API_BASE (half-wired)  │
│   POST /api/convert-heic      → proxies GENERATION_API_BASE OR raw store  │
│   GET  /api/uploads/[id]      → storage.readStoredFile  (read-back URL)   │
│   POST /api/clips/generate    → createJob + runPipeline (fire-and-forget) │
│   GET  /api/clips/[id]        → jobStore.getJob                           │
│   GET  /api/account/credits   → Kling /account/costs proxy                │
└───────────────┬─────────────────────────────────────────────────────────┘
                │
┌───────────────▼─────────────────────────────────────────────────────────┐
│  PIPELINE ORCHESTRATION  (lib/pipeline.ts)                               │
│   runPipeline(jobId, payload):  async, fire-and-forget after 202 return   │
│     1. resolve scene → build scenePrompt + motionPrompt                  │
│     2. getImageProvider().generateImage(...) → mirrorUrl into storage    │
│     3. materialize audio to temp dir                                     │
│     4. BRANCH on LIPSYNC_PROVIDER + audio size:                          │
│          A) kling + ≤5MB  → generateAvatarVideo (1 call) + ffmpeg remux  │
│          B) else          → getVideoProvider().generateVideo, then       │
│                             LatentSync subprocess OR ffmpeg merge        │
│     5. uploadBuffer(final) → updateJob(completed, 100%)                  │
│   Progress model: 0–30 image · 30–88 video/lipsync · 88–100 upload        │
└───────────────┬─────────────────────────────────────────────────────────┘
                │
        ┌───────┴────────┬──────────────────────────────────┐
┌───────▼──────┐ ┌────────▼─────────┐  ┌─────────────────────▼──────────┐
│  JOB STORE   │ │   PROVIDERS      │  │  STORAGE ADAPTER                 │
│ lib/jobStore │ │ lib/providers    │  │ lib/providers/storage.ts         │
│  .jobs/ JSON │ │                  │  │  .uploads/  ({id}.bin + .json)   │
│ create/get/  │ │  types.ts        │  │  uploadBuffer/readStoredFile/    │
│ update/delete│ │   Image/Video    │  │  mirrorUrl                       │
│ /prune       │ │   GenProvider    │  └──────────────────────────────────┘
│              │ │  index.ts        │
│              │ │   factory switch │  ┌──────────────────────────────────┐
│              │ │   on env vars    │  │  HTTP UTILS                       │
│              │ │  klingCore.ts    │  │ lib/providers/http.ts             │
│              │ │   auth + submit  │  │  pollUntil, downloadFile, sleep   │
│              │ │   (1303 retry) + │  └──────────────────────────────────┘
│              │ │   poll + coerce  │  ┌──────────────────────────────────┐
│              │ │  klingImage.ts   │  │  AVATAR (not behind interface)    │
│              │ │  klingVideo.ts   │  │ klingAvatar.ts                   │
│              │ │  falImage.ts     │  │  generateAvatarVideo()           │
│              │ │  eachlab.ts      │  └──────────────────────────────────┘
└──────────────┘ └──────────────────┘
        │
┌───────▼─────────────────────────────────────────────────────────────────┐
│  DATA CATALOGS  (lib/data/*)  — static TS                                │
│   shots.ts    101 Shot[] (id, motionPrompt, negativePrompt, thumb)       │
│   outfits.ts  146 items + presets + buildOutfitDescription()             │
│   lyrics.ts   15 fonts + DEFAULT_LYRICS_CONFIG + applyLyricsCase()       │
└──────────────────────────────────────────────────────────────────────────┘
        │
┌───────▼─────────────────────────────────────────────────────────────────┐
│  EXTERNAL SERVICES                                                       │
│   Kling AI       https://api-singapore.klingai.com  (image/video/avatar) │
│   fal.ai         https://fal.run  (FLUX, sync API)                        │
│   EachLab        https://api.eachlabs.ai  (aggregator fallback)           │
│   Supabase CDN   scene/outfit thumbnails (read-only images)              │
│   Local ffmpeg   remux + (legacy) ffmpeg-only lip-sync                    │
│   Local Python   LatentSync v1.5 via miniforge/conda (optional)          │
└──────────────────────────────────────────────────────────────────────────┘
```

---

## 3. Core Module Responsibilities

### `lib/pipeline.ts` — the orchestrator (single most important file)
- The only place that sequences the full job. Runs **after** the submit route
  has already returned `202`.
- Resolves the authored `Shot` from `SHOTS` to pull `motionPrompt` /
  `negativePrompt` (free-text `shotStyle` still works as a raw description).
- Owns the **progress range contract** the UI depends on (5→30→25→…→100).
- Owns the **lip-sync branch decision**: Kling-avatar vs legacy.
- Owns temp-dir lifecycle (`mkdtemp` → `rm -rf` in `finally`).
- All provider calls go through the interface — pipeline is provider-agnostic
  *except* for the avatar step, which imports `generateAvatarVideo` directly.

### `lib/jobStore.ts` — durable job state
- One JSON file per job under `.jobs/`. Exists because Next.js dev gives each
  route a fresh module instance, so an in-memory `Map` can't be shared between
  the submit route and the poll route. **Disk is the shared truth.**
- `id` is sanitized defensively in `jobPath` even though it's always a UUID.
- `pruneJobs` exists but is **never called** (see Debt #6).

### `lib/providers/types.ts` — the contract surface
- `ImageGenProvider` + `VideoGenProvider` interfaces — the seam the whole
  architecture is built around.
- `VideoGenInput` already models future Kling features (`imageTailUrl`,
  `shots[]`) that the UI doesn't use yet.

### `lib/providers/index.ts` — the factory
- `getImageProvider()` / `getVideoProvider()` switch on `IMAGE_PROVIDER` /
  `VIDEO_PROVIDER` env vars. **This is the only file to edit when adding a
  provider.**
- Note the asymmetric defaults: image defaults to `fal`, video defaults to
  `kling` (the README says Kling is the actual default for both — the code's
  `undefined`/`''` fallbacks reconcile this).

### `lib/providers/klingCore.ts` — Kling shared plumbing
- Auth: plain `Bearer` (the docs' AccessKey/SecretKey JWT story is outdated for
  API-key accounts).
- `klingSubmit`: **retries on Kling code `1303` (concurrency/QPS full)** with
  exponential backoff — this is load-bearing behavior.
- `klingPoll`: wraps `pollUntil` around the `succeed`/`failed` status machine.
- `toKlingMedia`: **the media-coercion contract** — accepts a public URL, a
  local `/api/uploads/{id}` read-back path, or raw base64, and returns whatever
  Kling accepts. This is what lets local dev work without a public tunnel.

### `lib/providers/kling{Image,Video,Avatar}.ts` — Kling implementations
- **Image**: routes to `kling-v1-5` (with `image_reference:"face"` +
  `human_fidelity`) when face refs are provided, else `kling-v3`. Only the first
  reference photo is used.
- **Video**: `image2video`, default `kling-v2-6` / `pro`, `cfg_scale` only on
  non-v2 models (ignored by v2.x). Models `imageTailUrl`/`shots[]` (v3) but
  pipeline never sends them.
- **Avatar**: `image2video` with `sound_file` — collapses video-gen + lip-sync
  into one call. **Not behind the provider interface.**

### `lib/providers/storage.ts` — pluggable storage
- `uploadBuffer` writes `{id}.bin` + sidecar `{id}.json` (filename + mime).
  Returns the `/api/uploads/{id}` path.
- `mirrorUrl`: fetch a provider's ephemeral URL → store locally → return our
  stable read-back path. Used because **Kling purges hosted URLs after ~30 days.**
- Designed to be swapped for S3/R2/Vercel Blob by editing this one file.

### `lib/providers/{falImage,eachlab}.ts` — alternate providers
- fal uses the **sync** `fal.run` API (the queue endpoint 404s on results).
- EachLab is an aggregator; `extractUrl` is **heuristic** across model output shapes.

### `lib/data/*` — static catalogs
- `shots.ts` is the source of `motionPrompt`/`negativePrompt` that actually
  drive generation quality.
- `outfits.ts` (146 items + presets) exports `buildOutfitDescription()` — the
  **only** thing that crosses into the backend is the joined *description text*
  (`"Top: … . Bottom: … . Shoes: … . Hat: … ."`). The 146 curated item images in
  Supabase are **UI thumbnails only**; they never reach any model. There is no
  try-on / garment-image call in the current flow (Kling's `virtual-try-on`
  endpoint is bundled in `kling-api-docs/` but unused). See §5.4 and Debt #1b.

### `app/api/*` — route handlers (intentionally thin)
- The submit route validates 3 required fields then **fire-and-forgets**
  `runPipeline` (`.catch` only logs). Returns immediately with the job id.

---

## 4. Key API Contracts

### 4.1 Provider interfaces (`lib/providers/types.ts`) — DO NOT BREAK

```ts
interface ImageGenProvider {
  readonly name: string;
  generateImage(input: ImageGenInput): Promise<ImageGenResult>;
}
//   ImageGenInput  { prompt; aspectRatio: 'portrait'|'square'|'landscape';
//                    referenceImageUrls?: string[] }
//   ImageGenResult { imageUrl; imageB64? }

interface VideoGenProvider {
  readonly name: string;
  generateVideo(input: VideoGenInput): Promise<VideoGenResult>;
}
//   VideoGenInput  { imageUrl; prompt; durationSeconds?; aspectRatio?;
//                    negativePrompt?; imageTailUrl?; shots?: [{prompt,durationSeconds}] }
//   VideoGenResult { videoUrl; posterUrl? }
```

### 4.2 Client↔server contracts (`lib/types.ts`) — DO NOT BREAK
- **`GeneratePayload`** (POST body to `/api/clips/generate`): `photoUrls[]`,
  `audioUrl`, `shotStyle`, lyrics config (5 fields), optional `creativePrompt`,
  optional `customOutfitDescription`, optional `outfitTier`/`outfitItemIds`.
- **`ClipStatusResponse`** (GET from `/api/clips/[id]`): `status`, `pipeline_step`,
  `progress` (0–100), `queue_position` (always null today), `output_url`,
  `preview_image_url`, `error_message`.

### 4.3 Storage adapter (`lib/providers/storage.ts`)
- `uploadBuffer(buf, filename, mime) → { id, url }` (url = `/api/uploads/{id}`)
- `readStoredFile(id) → { buffer, meta } | null`
- `mirrorUrl(srcUrl, filename, mime) → { id, url }`

### 4.4 Job record (`lib/jobStore.ts` `Job`)
`id · status · pipeline_step · progress · output_url · preview_image_url ·
error_message · created_at · updated_at`. Persisted verbatim to disk.

### 4.5 HTTP routes (from README + `app/api/*`)

| Route | Purpose |
|---|---|
| `POST /api/upload` | multipart → `uploadBuffer` → `{ url }` |
| `POST /api/audio/youtube` | proxy to `GENERATION_API_BASE` (else 501) |
| `POST /api/convert-heic` | proxy to `GENERATION_API_BASE` OR raw store |
| `GET /api/uploads/[id]` | read-back; immutable cache headers |
| `POST /api/clips/generate` | validate → `createJob` → fire-and-forget `runPipeline` → `202 {id,status}` |
| `GET /api/clips/[id]` | `ClipStatusResponse` |
| `GET /api/account/credits` | Kling `/account/costs` → `{ packs[] }` |

---

## 5. Major Data Flows

### 5.1 Submit-and-poll (the happy path)
```
Browser (/create)                        Server
  │ uploads: POST /api/upload ─────────►  uploadBuffer → returns http://host/api/uploads/{id}
  │ (and /api/audio/youtube if needed)
  │ POST /api/clips/generate (GeneratePayload)
  │ ──────────────────────────────────►  validate → createJob(id)
  │                                       runPipeline(id, payload).catch(log)   ← not awaited
  │ ◄──────────────────────────────────  202 { id, status:'pending' }
  │
  │ every 5s: GET /api/clips/{id}
  │ ──────────────────────────────────►  getJob → ClipStatusResponse
  │ ◄──────────────────────────────────  { status, pipeline_step, progress, output_url?, ... }
  │  …repeat until status ∈ completed|preview|failed  (client hard-cap: 180 polls = 15 min)
```

### 5.2 Media coercion (why local dev works without a tunnel)
```
photo on disk as /api/uploads/{id}
   │
   │ toKlingMedia() detects the upload path → readStoredFile → bytes → base64
   ▼
Kling receives raw base64 in `image` / `sound_file`   (no public URL needed)
   │
   │ Kling returns ephemeral hosted URL
   ▼
mirrorUrl() → fetch → uploadBuffer → /api/uploads/{newId}  (we now own a stable URL)
```
⚠ EachLab is the exception: it **fetches URLs**, so the legacy branch prepends
`NEXT_PUBLIC_BASE_URL` for `VIDEO_PROVIDER=eachlab`.

### 5.3 Two generation branches (lip-sync routing)
```
LIPSYNC_PROVIDER == 'kling'  AND  audio ≤ 5 MB?
├─ YES → klingAvatarBranch:
│          generateAvatarVideo(image, audioB64, prompt)   ← one call, video+lipsync
│          downloadFile(avatar.videoUrl)
│          ffmpegAudioMerge(avatarVideo, ORIGINAL audio)  ← re-stitch source audio for fidelity
│
└─ NO  → videoThenLipsyncBranch:
           getVideoProvider().generateVideo(imageUrl, motionPrompt, ...)   ← interface call
           downloadFile(video.videoUrl)
           if LIPSYNC_PROVIDER == 'latentsync':
               python3 tools/latentsync.py …  (30-min timeout) → on ANY failure → ffmpeg merge
           else (or fallback):
               ffmpegAudioMerge(rawVideo, audio)
```
Both branches end with `uploadBuffer(finalVideo)` → `updateJob(completed, 100)`.

### 5.4 Outfit flow (prompt-only — important caveat)
```
/create (step "outfit")
  user picks item IDs → OutfitSelection { tops, bottoms, shoes, hats }   app/create/page.tsx:55,392
  previews  = Supabase thumbnails via getOutfitThumbnailUrl()              UI-ONLY, never sent
        │
        │ on Generate:
        ▼
buildOutfitDescription(outfit)                                         lib/data/outfits.ts:213
  → "Top: <desc>. Bottom: <desc>. Shoes: <desc>. Hat: <desc>."
        │   (descriptions only — NO garment images)
        │ carried as customOutfitDescription in GeneratePayload            lib/types.ts:34
        ▼
POST /api/clips/generate ──► runPipeline                               pipeline.ts:49
        │
        ▼
buildScenePrompt() appends: "Artist outfit: <description>"             pipeline.ts:249
        │
        ▼
image provider only (Kling / fal)   ★ video + avatar steps NEVER see the outfit explicitly —
                                      outfit continuity downstream is implicit (they derive from
                                      the already-outfitted scene image).
```
**Why this matters:** outfit fidelity is 100% prompt-imagination. Someone
hand-curated 146 garment images (with meticulous descriptions like *"beige tan
canvas five-panel cap with all-over GG monogram print in taupe"*), but only the
words reach the model. The image that's supposedly being reproduced is never
sent. Kling's `virtual-try-on` API ships in the bundled docs
(`kling-api-docs/source/03-image/09-virtual-try-on.md`) and is the obvious
consumer of those garment images — it is unwired. This is the same
"designed-for-but-unwired" shape as the lyrics gap (Debt #1 / #1b).

---

## 6. Core Call Chains

**Submit chain:**
`POST /api/clips/generate` → `createJob` (`jobStore`) → `runPipeline` (`pipeline.ts`).

**Image-gen chain:**
`getImageProvider()` (`providers/index.ts`) → `KlingImageProvider.generateImage` →
`klingSubmit` + `klingPoll` (`klingCore`) → `pollUntil` (`http`) → `mirrorUrl` (`storage`).

**Video/lipsync chain (kling default):**
`generateAvatarVideo` (`klingAvatar`) → `klingSubmit` + `klingPoll` →
`downloadFile` (`http`) → `ffmpegAudioMerge` (`child_process` ffmpeg) →
`uploadBuffer` (`storage`).

**Poll chain:**
`GET /api/clips/[id]` → `getJob` (`jobStore`) → maps to `ClipStatusResponse`.

**Credits badge:**
`CreditsBadge` (`/create`) → `GET /api/account/credits` → Kling `/account/costs`.

---

## 7. Technical Debt (prioritized)

### 🔴 Functional gaps (user-visible)
1. **Lyrics overlay is configured in the UI but never applied.** `GeneratePayload`
   carries `includeLyrics`, `lyricsFont`, `lyricsCase`, `lyricsPosition`,
   `lyricsDifference` — `pipeline.ts` never reads them. The final video gets no
   burned-in lyrics. The `PhonePreview` shows a *sample* lyric, masking the gap.
   Either implement burning (ffmpeg drawtext) or remove the entire lyrics step.
1b. **Outfit fidelity is prompt-only; curated garment images are unused.** The
   outfit step ships 146 Supabase garment thumbnails, but only their text
   descriptions travel to the backend (`buildOutfitDescription` →
   `customOutfitDescription` → appended to the scene prompt). The garment images
   themselves never reach any model, so a "GG Monogram Cap" is conveyed solely
   by its worded description. Kling's `virtual-try-on` endpoint is bundled in
   `kling-api-docs/source/03-image/09-virtual-try-on.md` and is the obvious
   consumer — unwired. Same category as #1: a UI surface that promises more than
   the pipeline delivers. Wire try-on (the `kling-v1-5` face-reference path is a
   model for how a garment image could ride a second reference slot) or be
   explicit in the UI that outfits are descriptive guidance, not literal.
2. **Homepage + UI still describe the old pipeline.** FAQ: *"face swap → scene
   generation → lip sync → compositing → audio merge."* `PipelineStep` enum
   still contains `face_swap` / `bg_composite`, and `PIPELINE_LABELS` in
   `/create` maps `bg_composite` → "Compositing background." There is no face
   swap and no background compositing in the current flow. Misleading labels.

### 🟠 Abstraction leaks
3. **Lip-sync is NOT provider-agnostic.** The image/video steps go through
   interfaces; the lip-sync step imports `generateAvatarVideo` directly from
   `klingAvatar.ts`. The "swap providers via env var" promise does not cover
   lip-sync. Refactor target: a `LipSyncProvider` interface.
4. **`OutfitSelection` is defined twice** (`lib/types.ts:49` and
   `lib/data/outfits.ts:17`). Type-drift waiting to happen. Pick one.

### 🟡 Dead code / orphaned surface
5. **`jsonwebtoken` (+ `@types/jsonwebtoken`) dependency is unused.** Leftover
   from when Kling JWT (AccessKey/SecretKey) auth was used; the code now uses a
   plain Bearer API key. Remove from `package.json`.
6. **`pruneJobs` is defined but never called.** `.jobs/` and `.uploads/` grow
   unbounded — uploads and final clips are never deleted. Needs a cron/periodic
   sweep or TTL on read-back.
7. **Easy-Wav2Lip tooling is orphaned.** `tools/lipsync.py` + `setup_lipsync.sh`
   + `tools/Easy-Wav2Lip/` are a *second* lip-sync engine never referenced by any
   TS file (only `latentsync.py` is wired). Either wire it as a provider or delete.
8. **`/api/audio/youtube` and `/api/convert-heic` return `501 "Backend not
   configured"` unless `GENERATION_API_BASE`/`GENERATION_SESSION_TOKEN` are set.**
   Half-wired proxy to an external backend that isn't part of this repo's
   documented stack. Either document the backend or remove.
9. **`outfitTier` / `outfitItemIds`** are in `GeneratePayload` but unused — the
   pipeline consumes outfits *only* via `customOutfitDescription` text (see §5.4
   and Debt #1b for the broader prompt-only-fidelity issue).
10. **`glowColor` dead logic** in `/create`: `activeScene ? '#6366f1' : '#6366f1'`
    — both branches identical.
11. **`queue_position`** is always `null` — declared in the contract and rendered
    in the UI but never populated.

### 🟡 Robustness / correctness risks
12. **No job queue / concurrency control.** `runPipeline` is fire-and-forget per
    request. A burst of submits fans out to N concurrent Kling tasks and relies
    entirely on `klingSubmit`'s `1303` retry to survive. There is no global
    worker, no rate limit, no admission control.
13. **`jobStore` has no file locking.** Single-writer-per-job keeps this low-risk
    today, but `pruneJobs` reading while `updateJob` writes is a latent race.
14. **`canUseKlingAvatar` only checks the 5 MB size cap**, not the 2–300 s
    duration requirement mentioned in the Kling avatar docs/comments. An
    out-of-range duration will be submitted and fail at Kling.
15. **Client polling has no backoff** — flat 5 s `setTimeout` recursion; the
    15-min client cap is independent of the 30-min server/`klingPoll` timeout.
16. **Hardcoded ffmpeg default** `/opt/homebrew/bin/ffmpeg` (macOS/Homebrew).
    `FFMPEG_PATH` env override exists but the default is environment-coupled.
17. **Duplicated `/api/uploads/{id}` detection regex** appears in `pipeline.ts`
    (`materialize`) and `klingCore.ts` (`toKlingMedia`) — same magic string in
    two places.
18. **EachLab `extractUrl` is heuristic** across model-specific output shapes;
    fragile to upstream model changes. fal's queue endpoint "reliably 404s" per
    the source comment — the sync-only workaround is a known fragility.
19. **`.env.local` is present in the working tree** (correctly gitignored, but
    real keys live on disk). Any refactor that adds new secret env vars must
    update `.env.local.example`, not just code.

### ⚪ Process / hygiene
20. **Single `Initial commit` + a large pile of uncommitted changes.** The Kling
    migration, credits route, avatar provider, and core refactor are all uncommitted.
21. **No tests, no ESLint, no Prettier, no CI.** `tsc --noEmit` (via Next build)
    is the only guardrail.

---

## 8. Engineering Constraints for Refactoring

Treat these as invariants. Breaking them silently regresses the system.

### Architecture seams — preserve exactly
- **C1. Provider-agnostic pipeline.** Any new image/video vendor must implement
  `ImageGenProvider` / `VideoGenProvider` and be added **only** to the factory
  switch in `lib/providers/index.ts`. Do not branch on provider identity inside
  `pipeline.ts` (the one existing exception — the avatar import — is itself debt #3).
- **C2. Storage adapter signatures.** `uploadBuffer` / `readStoredFile` /
  `mirrorUrl` must keep their current signatures so S3/R2/Vercel Blob can drop in.
  New storage backends edit one file.
- **C3. `toKlingMedia` media-coercion contract.** Must keep accepting
  `http(s) URL | /api/uploads/{id} | raw base64` and returning whatever Kling
  takes. This is what removes the public-tunnel requirement in local dev.
- **C4. Kling submit/poll behavior.** Preserve the `1303` concurrency backoff in
  `klingSubmit` and the `succeed`/`failed` status machine in `klingPoll`.
- **C5. Disk-backed job store.** Do not regress to in-memory state — Next.js dev
  gives each route its own module instance, so an in-memory `Map` is not shared
  between the submit and poll routes. `.jobs/` on disk is the shared truth.

### Client contracts — do not break
- **C6. `GeneratePayload` and `ClipStatusResponse` shapes** (`lib/types.ts`) are
  the public API the browser depends on. Additive changes only.
- **C7. Progress-range semantics.** The UI's progress bar and step labels assume
  `0–30` = image, `30–88` = video/lipsync, `88–100` = upload. Keep these bands
  (or update `PIPELINE_LABELS` + the homepage FAQ together).
- **C8. Read-back URL scheme.** Uploaded and generated media are addressed as
  `/api/uploads/{id}`; absolute vs relative is normalized inside the app. Don't
  leak provider-internal URLs to the client.

### Behavioral rules — keep intact
- **C9. Avatar branch always re-stitches the original audio** via
  `ffmpegAudioMerge` after the avatar call, for full fidelity. Do not serve the
  avatar's re-encoded audio directly.
- **C10. The 5 MB audio cap routes to the legacy branch.** Keep this fallback;
  it's the documented reason the legacy `i2v` + lip-sync path still exists.
- **C11. LatentSync failure must fall back to ffmpeg merge** (current behavior).
  Python is optional; the pipeline must never hard-fail just because LatentSync
  is missing/broken.
- **C12. Env-var provider selection** (`IMAGE_PROVIDER` / `VIDEO_PROVIDER` /
  `LIPSYNC_PROVIDER`) is config, not code. No provider identity in source files
  outside `lib/providers/*`.
- **C13. Temp-dir cleanup.** `runPipeline` wraps everything in `mkdtemp` +
  `rm -rf` in `finally`. Any new branch must honor this — never leak temp media.

### Security / hygiene — non-negotiable
- **C14. `.env.local`, `.uploads/`, `.jobs/` stay gitignored.** Never commit
  secrets, user uploads, or job state.
- **C15. Job-id sanitization** (`jobPath`, `safeId`) must remain — even though
  ids are UUIDs today, it's defense-in-depth against path traversal.
- **C16. No new dependency without justification.** `jsonwebtoken` is the
  cautionary tale. The current dep set is minimal on purpose.

---

### TL;DR for the next refactor
The system is a clean, small, single-purpose Next.js app whose whole elegance
lives in **`lib/providers/` (interfaces + factory) + `lib/pipeline.ts`
(branching orchestrator) + `lib/jobStore.ts` (disk truth)**. Keep those seams
intact, fix the **lyrics-never-applied** functional gap and the **stale
`face_swap`/`bg_composite` naming** first, then promote lip-sync behind a
`LipSyncProvider` interface so the provider-agnostic promise becomes complete.
