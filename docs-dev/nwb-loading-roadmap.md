# SanPy Web — NWB loading roadmap (Mode 1 / DANDI)

## Disclaimer

This document is an **overview and a proposed plan**. It is **not** a source of
truth for runtime behavior.

- **Source of truth:** executable code (especially `PackageNwbFile.open`, App
  catalog/sweep handlers, `nwbByteCache`, and any active Range Worker path).
- When this plan and the code disagree, **trust the code**, then update this
  document.
- Claims in comments, footers, or older notes are not behavior until the code
  matches them.

Scope: **sanpy-web** loading of icephys NWB waveforms for `sanpy-package`
(Mode 1), typically via remote DANDI `raw_nwb_url`. Out of scope: Zarr
collections, NicePool table discovery/selection design, and the Python export
producer except where catalog columns feed the open path.

---

## Goals (product contract)

We need **all** of the following. Goal 6 is a **major** goal, not a nice-to-have.

1. **Correctness** — Plot the right icephys response (and command when present)
   for the selected catalog file and sweep.
2. **Cancel on row change** — In-flight NWB open/read work aborts when the user
   selects another catalog row; the UI must not apply a stale open to the wrong
   stem.
3. **Snappy sweeps after open** — Once a file is open for plotting, next/prev
   sweep (and sweep scrub) must not re-pay a multi‑megabyte network cost.
4. **Durable revisit cache** — After a file has been fully fetched in this
   browser, selecting that file again should not re-download the whole NWB from
   DANDI when the Cache API is available and the write succeeded.
5. **Honest UX** — Footer/status reflects what is actually happening
   (e.g. full-file download). Hard NWB failures surface in the GUI
   (`packageNwbError` / footer error). Do not imply a streaming path that is
   not the active default.
6. **First paint from partial remote read** — On catalog select, show a usable
   plot (metadata + **sweep 0**, or equivalent) from a **partial** remote read
   **without giving up goals 3 and 4**.

### Non-goals (this roadmap)

- Fixing DANDI S3 CORS policy itself (we work around it in the client).
- Using this document to design NicePool ↔ main-GUI selection.
- Declaring Zarr and package NWB as one backend (they are separate formats).

---

## Why and how we have failed

**Headline failure:** we have not shipped an architecture that satisfies
**goal 6 together with goals 3 and 4**. We repeatedly optimized time-to-first
sweep, then lost snappy later sweeps and/or revisit caching—or restored 3–4 by
abandoning 6 as the default open path.

| Pattern | What happened |
|---|---|
| Range-first open | Worker + HTTP Range can open with less than a full download for first paint (directionally goal 6). Later sweeps still triggered many small Range GETs → **failed goal 3**. |
| Background fill → Cache | Fill of the whole file is slow (many 16 KiB chunks). Leaving the row **aborts** fill → incomplete work is not cached → **failed goal 4** on file1 → file2 → file1. |
| “Size from Content-Range” in the browser | DANDI S3 returns Range `206` on the wire but CORS exposes mainly `ETag`, so JS often cannot read `Content-Range` → probe noise / fallbacks; size must come from elsewhere (e.g. assets API `contentSize`) if Range is used. |
| Cache API keys | Non-`http(s)` cache keys caused `cache.put` failures that were swallowed → revisits looked uncached even after a full download → **failed goal 4**. Fixed scheme: `https://sanpy-web.local/nwb/…` (`sanpy-web-nwb-v2`). |
| Oscillating defaults | Full-file → Range-as-default → full-file again without a written acceptance bar for “6 ∧ 3 ∧ 4” → regressions and confusion about what “loaded” means. |
| Mixed debugging | NicePool selection bugs and NWB load/CORS console noise were investigated together; they are mostly orthogonal. |

**Interim default (honest):** Mode 1 currently prefers **full-file download on
cache miss** + bytes backend. That can meet goals **1–5** when Cache works, and
**explicitly fails goal 6** on cold open (entire NWB, often &gt;10 MB, before
plot).

---

## Current architecture (verify in code)

### User-visible sequence (catalog row)

1. User selects a catalog stem → `selectPackageFile` in `App.vue`.
2. Prior NWB open/plot work is aborted; previous `PackageNwbFile` is closed.
3. Package JSON/CSV for the row load via `loadSanPyPackageFile` (separate from
   NWB bytes).
4. NWB URL from catalog: prefer absolute `raw_nwb_url`, else
   `raw_nwb_relpath`.
5. `PackageNwbFile.open`:
   - **Cache hit** → open bytes in h5wasm on the page thread (no DANDI
     re-download).
   - **Cache miss** → footer `Downloading full NWB…` → one full-file
     `fetch` / `ResourceFetch` → `writeNwbBytes` → bytes backend.
6. Viewer installs a `SanPyPackageSignalSource` for the current sweep;
   `readSweep` hits an in-memory sweep sample cache after the first read of
   that sweep index.
7. Hard open failure → `packageNwbError` (catalog/spikes can still show);
   abort errors do not become sticky NWB errors.

### Sweep toolbar

`selectSweep` → viewer reload for the new sweep index against the **already
open** `PackageNwbFile`. With the bytes backend, that should be local (goal 3).
There is no keep-alive of the open file across **catalog** row changes: leaving
a row closes the NWB handle; return opens again (from Cache when possible).

### Module map

| Module | Role |
|---|---|
| `src/data/sanPyPackageNwb.ts` | `PackageNwbFile` open/read/close; bytes vs Range backend types; **default open = cache then full-file** |
| `src/data/nwbByteCache.ts` | Cache API read/write; `nwbCacheKey`; store name `sanpy-web-nwb-v2` |
| `src/data/resourceFetch.ts` | Fetch abstraction (HTTP + optional folder handles) |
| `src/data/nwbDandiUrl.ts` | Resolve DANDI API download URLs to blob URLs; `fetchDandiAssetContentSize` for CORS-visible size |
| `src/data/nwbRangeMount.ts` | Range VFS mount + chunk map (in tree) |
| `src/data/nwbRangeSession.ts` / `nwbRangeWorker.ts` | Worker RPC for Range open/read/fill (in tree; **not** Mode 1 default open) |
| `src/data/sanPyPackageSignalSource.ts` | Signal-viewer adapter; `getRange` → `readSweep` |
| `src/App.vue` | Catalog/sweep orchestration, abort, footer, `packageNwbError` |

### Backends (same format, two I/O strategies)

Not “Zarr vs package.” Inside one package NWB open:

| Backend | Meaning |
|---|---|
| **bytes** | Full file in memory (page-thread h5wasm). Default after current open path. |
| **range** | Worker + HTTP Range chunk reads. Implemented; not selected by default open. |

**Range → bytes live promotion** (swap backend mid-session after fill without
tearing down the plot) is **not implemented** and needs an explicit design
before Range-first can meet goals 3 and 4 together. Do not treat “fill
finished in the Worker” as automatic promotion.

### Caching contract

- Keys: `https://sanpy-web.local/nwb/asset/{assetId}` or
  `…/nwb/url/{encodeURIComponent(url)}`.
- Write: after a successful **full-file** download (current default). A future
  Range path may write only when the assembled file is **complete**.
- Read: start of `PackageNwbFile.open`.
- Cache hit still **reopens** into a new in-memory h5wasm file; it does not
  skip package row JSON/CSV loads.
- Quota / private-mode failures must not block open (writes may no-op).

### DANDI / browser constraints

- Mode 1 catalogs prefer stable S3 `raw_nwb_url` values.
- S3 often allows CORS `*` and Range `206`, but **exposed headers** may omit
  `Content-Range` / `Content-Length` → browser JS cannot size the file from
  those headers.
- DANDI assets API JSON `contentSize` is a CORS-visible size source when
  `asset_id` is present.
- API `…/assets/{id}/download/` URLs should be resolved once to a blob URL for
  repeated reads (rate limits / redirect churn).

---

## Target architecture (goal 6 ∧ 3 ∧ 4)

Desired end state (implement; currently unmet as default):

1. Cache miss → obtain **known file size** without relying on readable
   `Content-Range` (e.g. `contentSize`).
2. Open via **Range Worker**: enough bytes for HDF5 structure + **sweep 0** →
   first paint (goal 6).
3. **Same session:** either (a) finish filling chunks so later sweeps are
   cheap, and/or (b) **promote** to bytes backend once a full copy exists—
   designed handoff, not accidental (goal 3).
4. Persist **complete** bytes to Cache API; row change must not throw away
   fill work that is already complete; define policy for in-flight fill when
   the user leaves early (goal 4).
5. Cache hit → bytes open (same as today).
6. UX: distinct statuses for “first paint / filling”, “downloading full file”,
   and hard failure (goal 5).

Acceptance bar before Range-first (or any partial-read path) is default again:

- Cold open: first plot without waiting for the entire object download.
- Within the same open: next/prev sweep stays snappy (goal 3).
- File A → file B → file A after A’s full bytes were obtained: no full
  re-download when Cache works (goal 4).
- Cancel still correct (goal 2).

---

## Phased plan

### P0 — Interim full-file + working cache (current direction)

- Default open: cache → full-file → bytes.
- Valid `https` Cache keys; versioned cache name.
- Footer on full-file download; hard-fail → `packageNwbError`.
- Document that **goal 6 is unmet** while this is default.
- Verify: next sweep after open is fast; revisit after completed download is
  cache hit.

### P1 — Revisit / session UX (optional, still without goal 6)

- Only if needed after P0 smoke: e.g. clearer cache-hit footer, eviction
  helpers, or a small in-memory LRU of recent full files (trade RAM). Do not
  pretend this delivers goal 6.

### P2 — Partial-read first paint behind a flag

- Re-enable Range (or equivalent) behind an explicit flag/default-off.
- Size via `contentSize` (or catalog column if added later).
- Prove TTFB to sweep 0 on DANDI without claiming goals 3–4 yet.
- Measure: bytes transferred to first paint; time to first plot.

### P3 — Meet goals 3 and 4 with partial-read open

- Design and implement **fill completion** and/or **Range → bytes promotion**.
- Policy for abort on row change vs continuing fill in background for cache
  only (product choice—decide explicitly).
- Pass the acceptance bar in “Target architecture.”
- Then make partial-read the Mode 1 default.

### P4 — Hardening

- Progress in footer (bytes / percent) if useful.
- Automated tests for cache key scheme, open order, abort; optional recorded
  fixtures for CORS header blindness.
- Cache eviction UI or docs for developers clearing `sanpy-web-nwb-v2`.

---

## Verification matrix

| Check | Expectation (P0) | Expectation (goal 6 done) |
|---|---|---|
| Cold catalog select | Full download; footer `Downloading full NWB…`; then plot | Partial read; early plot; not full object wait |
| Next sweep after open | Fast; no full re-download | Fast; no painful Range storm |
| File A → B → A after A fully fetched | Cache hit; no DANDI full re-get | Same |
| Row change during open | Abort; no stale apply | Same |
| NWB open hard-fail | `packageNwbError`; spikes/catalog OK | Same |

Automated: `npm run check` in sanpy-web; extend unit tests when open-order or
cache key behavior changes. Interactive smoke remains required for DANDI.

---

## Open decisions

1. On row change during background fill: **abort only** vs **continue fill to
   warm Cache** for that asset (costs bandwidth/CPU off-UI).
2. Prefer **promotion to bytes** vs **stay on Range forever** after fill for
   goal 3.
3. Whether the export catalog should embed `content_size` to avoid an assets
   API round-trip (optional optimization).
4. Feature-flag naming and how developers toggle P2/P3 locally.

**Senior default if undecided:** continue fill to Cache in the background after
row change only when fill is near-complete or cheap; otherwise abort; **promote
to bytes** once a full copy exists so sweep I/O matches today’s snappy path.

---

## Related code entry points

- `src/data/sanPyPackageNwb.ts` — open policy
- `src/data/nwbByteCache.ts` — Cache API
- `src/App.vue` — `selectPackageFile`, `selectSweep`, loading footer
- `src/data/nwbRange*.ts` — deferred Range implementation
- `src/data/nwbDandiUrl.ts` — DANDI URL resolve + `contentSize`
