/**
 * Read an optional hosted collection URL from the SanPy Web page query string.
 *
 * ``?collection=<url>`` opens a remote ``sanpy-package`` or ``sanpy-zarr`` root
 * on startup. Absent or blank values mean no auto-open.
 */

/** Return a normalized absolute ``http(s)`` URL from ``?collection=``, or ``null``. */
export function collectionQueryParam(pageUrl: string | URL): string | null {
  const page =
    typeof pageUrl === 'string' ? new URL(pageUrl, 'http://localhost/') : new URL(pageUrl.href)
  const raw = page.searchParams.get('collection')
  if (raw === null) return null
  const trimmed = raw.trim()
  if (!trimmed) return null
  let resolved: URL
  try {
    resolved = new URL(trimmed)
  } catch {
    throw new Error(`Invalid collection URL in ?collection=: ${JSON.stringify(raw)}`)
  }
  if (resolved.protocol !== 'http:' && resolved.protocol !== 'https:') {
    throw new Error(
      `Unsupported collection URL protocol in ?collection=: ${JSON.stringify(resolved.protocol)} (expected http: or https:)`,
    )
  }
  return resolved.href.replace(/\/?$/, '/')
}
