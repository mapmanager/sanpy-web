/** Detect and load either SanPy Zarr or SanPy package ``collection.json``. */

import type { LoadedSanPyPackage } from '../models/sanPyPackage'
import type { LoadedSanPyCollection, ResourceFetch } from '../models/traceCollection'
import { SANPY_PACKAGE_FORMAT } from '../models/sanPyPackage'
import { loadSanPyPackage } from './sanPyPackageLoader'
import { loadSanPyCollection } from './sanPyZarrLoader'

function object(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function rootUrl(value: string | URL): URL {
  const base = typeof window === 'undefined' ? 'http://localhost/' : window.location.href
  return new URL(String(value).replace(/\/?$/, '/'), base)
}

export type OpenedSanPyRoot =
  | { kind: 'zarr'; loaded: LoadedSanPyCollection }
  | { kind: 'package'; loaded: LoadedSanPyPackage }

/**
 * Open a folder or URL that contains ``collection.json`` (or ``sanpy/collection.json``).
 *
 * Branches on ``format``: ``sanpy-zarr`` vs ``sanpy-package``.
 */
export async function openSanPyRoot(
  root: string | URL,
  resourceFetch: ResourceFetch = (input, init) => globalThis.fetch(input, init),
  signal?: AbortSignal,
): Promise<OpenedSanPyRoot> {
  const resolved = rootUrl(root)
  const atRoot = await loadJsonOptional(new URL('collection.json', resolved), resourceFetch, signal)
  if (atRoot !== null) {
    return openFromRaw(resolved, atRoot, resourceFetch, signal)
  }
  const nested = new URL('sanpy/', resolved)
  const nestedRaw = await loadJsonOptional(new URL('collection.json', nested), resourceFetch, signal)
  if (nestedRaw !== null) {
    return openFromRaw(nested, nestedRaw, resourceFetch, signal)
  }
  throw new Error(`Could not find collection.json under ${resolved.href}`)
}

async function loadJsonOptional(
  url: URL,
  resourceFetch: ResourceFetch,
  signal?: AbortSignal,
): Promise<unknown | null> {
  const response = await resourceFetch(url, signal ? { signal } : undefined)
  if (response.status === 404) return null
  if (!response.ok) throw new Error(`Could not load ${url.href}: HTTP ${response.status}`)
  return await response.json()
}

async function openFromRaw(
  root: URL,
  raw: unknown,
  resourceFetch: ResourceFetch,
  signal?: AbortSignal,
): Promise<OpenedSanPyRoot> {
  if (!object(raw)) throw new Error('Invalid collection.json: expected an object')
  if (raw.format === 'sanpy-zarr') {
    return { kind: 'zarr', loaded: await loadSanPyCollection(root, resourceFetch, signal) }
  }
  if (raw.format === SANPY_PACKAGE_FORMAT) {
    return { kind: 'package', loaded: await loadSanPyPackage(root, resourceFetch, signal) }
  }
  throw new Error(
    `Unsupported collection format in collection.json: found ${JSON.stringify(raw.format)}`,
  )
}
