# SanPy Web — Agent Instructions

SanPy Web is a static Vue/TypeScript viewer for SanPy collections. Keep package
transport and adaptation in this repository; keep reusable plotting behavior in
`@mapmanager/signal-viewer` / `@mapmanager/nicepool`.

Supported `collection.json` formats (branch on `format`):

- `sanpy-zarr` (`version: 1.0-draft`) — waveforms + analysis tables
- `sanpy-package` (`version: 3`) — ipfx layout from `../sanpy/scripts/ipfx`
  (catalog + JSON/CSV + NicePool + mirrored NWB waveforms). Viewer contract:
  `../sanpy/scripts/ipfx/docs/sanpy-package-viewer-contract.md`. Param/metadata
  cards use packaged `*.schema.json` titles (not Zarr `*_definitions.json`).
  NicePool table glue lives under `nicepool_tables/` (`*.columns.json`,
  `*.dataset.json`, `*.nicepool_state.json`); do not hard-code column or
  preFilter names in the client. Package-level `trace_overlays.json` drives
  signal-viewer scatter markers; NWB→`SignalSource` lives in this repo for now
  (not `@mapmanager`). Open/serve the package **parent** (`OUTPUT_ROOT`) so
  `../sub-*/….nwb` resolves.

- Treat producer on-disk JSON/CSV/schemas as the contract for each format.
- Treat `../mapmanager-web-components/packages/signal-viewer` as the viewer API.
- Use `../cloudscope-web` read-only for architectural patterns; do not copy its OME domain model.
- Production builds must remain static and support hosted URLs. Local folder access is progressive enhancement.
- Run `npm run check` before handoff.

Work as a senior developer: verify facts from code, tests, or authoritative APIs
rather than guessing. When user input is genuinely required, ask a focused
question and include a clear senior-level recommendation.
