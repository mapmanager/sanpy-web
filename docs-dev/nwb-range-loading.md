# NWB loading (sanpy-web) — current baseline

Progressive Range/Worker streaming was reverted. Remote and local NWBs use:

1. Cache API hit → open full bytes in h5wasm on the page thread  
2. Cache miss → full-file `fetch` / `ResourceFetch`, then write Cache API  
3. Row change aborts the prior `AbortController` (fetch + plot install)  
4. Apply open only if `selectedStem` still matches  

Footer status shows `Loading <file>…` / `Loading <file> sweep N…`.

Streaming redesign is deferred until this cancel + plot-swap path is solid.
