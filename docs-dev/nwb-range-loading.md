# NWB loading (sanpy-web)

## Order of attempts

1. **Cache API hit** → open full bytes in h5wasm on the page thread  
2. **Cache miss (http/https)** → **Worker + HTTP Range**  
   - Probe size with `GET Range: bytes=0-0` (not HEAD; signed S3 rejects HEAD)  
   - Open icephys metadata + read sweep 0 before plot swap  
   - Same Worker **keeps fetching remaining chunks** until complete or the session is closed (row change aborts)  
   - On complete fill → write assembled bytes to Cache API under the same key (next open is step 1)  
   - No mid-session swap from Range → full-file reader  
3. **Range open failure** → one full-file `fetch` / `ResourceFetch`, write Cache API, page-thread open  

## Cancel

Catalog row change aborts the prior `AbortController` and closes the prior `PackageNwbFile` (terminates the Worker). Apply open only if `selectedStem` still matches.

## DANDI

Mode 1 `raw_nwb_url` prefers stable S3 blob URLs (CORS `*`, Range `206`). API download URLs are resolved once to the blob URL (Neurosift-style) when present.
