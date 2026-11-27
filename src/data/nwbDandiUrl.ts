/**
 * Resolve DANDI API download URLs to the underlying blob URL once.
 *
 * Following ``api…/assets/…/download/`` on every Range request doubles traffic
 * and can hit API rate limits (Neurosift ``dandiUrlResolver`` pattern). Mode 1
 * catalogs prefer stable S3 ``raw_nwb_url`` values; this helper covers API URLs.
 */

const DANDI_DOWNLOAD =
  /^https:\/\/api(\.sandbox)?\.dandiarchive\.org\/api\/assets\/[0-9a-f-]+\/download\/?$/i

const LIFETIME_MS = 10 * 60 * 1000

const resolved = new Map<string, { at: number; url: Promise<string> }>()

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
