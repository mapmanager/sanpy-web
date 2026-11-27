/**
 * Persistent full-file NWB byte cache (Cache API when available).
 *
 * One keying scheme for remote DANDI assets and full-file opens. Range Workers
 * keep an in-memory chunk map only; when every chunk is present they write the
 * assembled full file here so the next open is a cache hit. Partial/aborted
 * fills are never stored.
 */

const CACHE_NAME = 'sanpy-web-nwb-v1'

function cacheAvailable(): boolean {
  return typeof caches !== 'undefined'
}

/**
 * Build a stable cache key for one NWB asset.
 *
 * @param options.assetId - DANDI asset UUID when known
 * @param options.url - Absolute download URL
 */
export function nwbCacheKey(options: { assetId?: string | null; url: string }): string {
  const assetId = options.assetId?.trim()
  if (assetId) {
    return `sanpy-nwb:asset:${assetId}`
  }
  return `sanpy-nwb:url:${options.url}`
}

/**
 * Return cached bytes for a key, or null on miss / unavailable Cache API.
 *
 * @param key - Stable cache key from {@link nwbCacheKey}
 */
export async function readNwbBytes(key: string): Promise<Uint8Array | null> {
  if (!cacheAvailable()) return null
  try {
    const cache = await caches.open(CACHE_NAME)
    const match = await cache.match(key)
    if (!match) return null
    return new Uint8Array(await match.arrayBuffer())
  } catch {
    return null
  }
}

/**
 * Store full NWB bytes under a stable key.
 *
 * @param key - Stable cache key from {@link nwbCacheKey}
 * @param bytes - Complete file bytes
 * @param contentType - Optional Content-Type to record on the Response
 */
export async function writeNwbBytes(
  key: string,
  bytes: Uint8Array,
  contentType = 'application/x-nwb',
): Promise<void> {
  if (!cacheAvailable()) return
  try {
    const cache = await caches.open(CACHE_NAME)
    const body = bytes.slice().buffer
    const response = new Response(body, {
      status: 200,
      headers: {
        'Content-Type': contentType,
        'Content-Length': String(bytes.byteLength),
      },
    })
    await cache.put(key, response)
  } catch {
    // Quota or private-mode failures must not block open.
  }
}

/**
 * Remove one cached NWB (manual eviction).
 *
 * @param key - Stable cache key from {@link nwbCacheKey}
 */
export async function deleteNwbBytes(key: string): Promise<void> {
  if (!cacheAvailable()) return
  try {
    const cache = await caches.open(CACHE_NAME)
    await cache.delete(key)
  } catch {
    // ignore
  }
}

/**
 * Clear the entire NWB byte cache (manual eviction).
 */
export async function clearNwbByteCache(): Promise<void> {
  if (!cacheAvailable()) return
  try {
    await caches.delete(CACHE_NAME)
  } catch {
    // ignore
  }
}
