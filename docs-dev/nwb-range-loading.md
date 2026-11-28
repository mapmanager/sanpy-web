# NWB loading (sanpy-web)

## Order of attempts

1. **Cache API hit** → open full bytes in h5wasm on the page thread  
2. **Cache miss (http/https)** → **Worker + HTTP Range**  
   - Prefer known total size from DANDI `GET /api/assets/{id}/` → `contentSize` when `asset_id` is present (JSON body is CORS-visible)  
   - Otherwise probe size with `GET Range: bytes=0-0` and read `Content-Range` (works when the server exposes that header to JS)  
   - Open icephys metadata + read sweep 0 before plot swap  
   - Same Worker **keeps fetching remaining chunks** until complete or the session is closed (row change aborts)  
   - On complete fill → write assembled bytes to Cache API under the same key (next open is step 1)  
   - No mid-session swap from Range → full-file reader  
3. **Range open failure** → footer loading status (`Range unavailable; downloading full NWB…`) → one full-file `fetch` / `ResourceFetch`, write Cache API, page-thread open  
4. **Hard open failure** (Range + full-file both fail) → `packageNwbError` in the viewer; catalog/spikes still load

## Cancel

Catalog row change aborts the prior `AbortController` and closes the prior `PackageNwbFile` (terminates the Worker). Apply open only if `selectedStem` still matches.

## DANDI

Mode 1 `raw_nwb_url` prefers stable S3 blob URLs (`Access-Control-Allow-Origin: *`, Range `206`). DANDI S3 CORS currently exposes only `ETag`, so the browser **cannot** read `Content-Range` or `Content-Length` from XHR/`fetch` — that is why size comes from the assets API `contentSize` instead of the Range probe. API download URLs are resolved once to the blob URL (Neurosift-style) when present.
