/**
 * Build Neurosift deep-links from catalog ``neurosift_url`` values.
 *
 * File-level URLs are exported in the package catalog. Sweep tabs append
 * ``tab=/acquisition/{responseSeriesName}`` at runtime from the open NWB.
 */

/**
 * Return a catalog ``neurosift_url`` when it is a usable absolute URL.
 *
 * @param value - Raw catalog cell
 */
export function catalogNeurosiftUrl(value: unknown): string | null {
  if (typeof value !== 'string' || !value.trim()) return null
  try {
    const url = new URL(value.trim())
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null
    return url.href
  } catch {
    return null
  }
}

/**
 * Append a Neurosift acquisition-series tab to a file-level Neurosift URL.
 *
 * @param fileNeurosiftUrl - Catalog ``neurosift_url`` (file open)
 * @param responseName - NWB ``acquisition/{name}`` series for the sweep
 */
export function neurosiftSweepUrl(fileNeurosiftUrl: string, responseName: string): string | null {
  const base = catalogNeurosiftUrl(fileNeurosiftUrl)
  if (!base || !responseName) return null
  const url = new URL(base)
  url.searchParams.set('tab', `/acquisition/${responseName}`)
  return url.href
}
