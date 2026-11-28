/**
 * Resolve DANDI API download URLs to the underlying blob URL once.
 *
 * Following ``api…/assets/…/download/`` on every Range request doubles traffic
 * and can hit API rate limits (Neurosift ``dandiUrlResolver`` pattern). Mode 1
 * catalogs prefer stable S3 ``raw_nwb_url`` values; this helper covers API URLs.
 *
 * DANDI S3 CORS exposes only ``ETag``, so browsers cannot read ``Content-Range``
 * or ``Content-Length``. Use {@link fetchDandiAssetContentSize} for Range opens.
 */

const DANDI_DOWNLOAD =
  /^https:\/\/api(\.sandbox)?\.dandiarchive\.org\/api\/assets\/[0-9a-f-]+\/download\/?$/i

const ASSET_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const LIFETIME_MS = 10 * 60 * 1000

const resolved = new Map<string, { at: number; url: Promise<string> }>()
const contentSizeCache = new Map<string, { at: number; size: Promise<number | null> }>()

/**
 * True when ``url`` is a DANDI API asset download endpoint.
 *
 * @param url - Absolute URL string
 */
export function isDandiApiDownloadUrl(url: string): boolean {
  return DANDI_DOWNLOAD.test(url)
}

/**
 * Return a blob URL suitable for repeated Range GETs.
 *
 * Non-API URLs are returned unchanged. API download URLs are resolved with
 * ``GET Range: bytes=0-0`` (signed S3 rejects HEAD) and cached for ten minutes.
 *
 * @param url - Absolute NWB URL (API download or direct blob)
 * @returns Resolved absolute URL for Range reads
 */
export async function resolveNwbBlobUrl(url: string): Promise<string> {
  if (!isDandiApiDownloadUrl(url)) return url
  const known = resolved.get(url)
  if (known && Date.now() - known.at < LIFETIME_MS) return known.url
  const target = fetch(url, { headers: { Range: 'bytes=0-0' } }).then(async (response) => {
    await response.arrayBuffer()
    if (!response.ok && response.status !== 206) {
      throw new Error(`HTTP ${response.status} resolving ${url}`)
    }
    return response.url || url
  })
  target.catch(() => {
    resolved.delete(url)
  })
  resolved.set(url, { at: Date.now(), url: target })
  return target
}

/**
 * Read ``contentSize`` from the DANDI assets API (JSON body is CORS-visible).
 *
 * Returns ``null`` when the id is invalid, the request fails, or size is absent.
 * Soft-fails so Range open can still try a Content-Range probe.
 *
 * @param assetId - DANDI asset UUID
 * @param signal - Optional abort signal
 * @param options.sandbox - Use sandbox API host
 */
export async function fetchDandiAssetContentSize(
  assetId: string,
  signal?: AbortSignal,
  options?: { sandbox?: boolean },
): Promise<number | null> {
  const id = assetId.trim()
  if (!ASSET_ID.test(id)) return null
  const cacheKey = `${options?.sandbox ? 'sandbox' : 'prod'}:${id}`
  const known = contentSizeCache.get(cacheKey)
  if (known && Date.now() - known.at < LIFETIME_MS) return known.size

  const host = options?.sandbox ? 'api.sandbox.dandiarchive.org' : 'api.dandiarchive.org'
  const sizePromise = fetch(`https://${host}/api/assets/${id}/`, { signal })
    .then(async (response) => {
      if (!response.ok) return null
      const data = (await response.json()) as { contentSize?: unknown }
      return parsePositiveInt(data.contentSize)
    })
    .catch(() => null)

  sizePromise.then((size) => {
    if (size == null) contentSizeCache.delete(cacheKey)
  })
  contentSizeCache.set(cacheKey, { at: Date.now(), size: sizePromise })
  return sizePromise
}

function parsePositiveInt(value: unknown): number | null {
  if (typeof value === 'number' && Number.isInteger(value) && value > 0) return value
  if (typeof value === 'string' && /^\d+$/.test(value)) {
    const parsed = Number(value)
    if (Number.isInteger(parsed) && parsed > 0) return parsed
  }
  return null
}
