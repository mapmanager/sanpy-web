/** Browser NWB reader for ``sanpy-package`` icephys files (h5wasm). */

import type { ResourceFetch } from '../models/traceCollection'
import { abortError, throwIfAborted } from './abortError'
import { nwbCacheKey, readNwbBytes, writeNwbBytes } from './nwbByteCache'
import { fetchDandiAssetContentSize } from './nwbDandiUrl'
import { NwbRangeSession } from './nwbRangeSession'
import {
  readSweepSamples,
  recordingFromHandle,
  scaleSiToDisplay,
  type H5File,
  type PackageNwbRecording,
  type PackageNwbSweepSamples,
} from './packageNwbIcephys'
import { packageResourceUrl } from './sanPyPackageLoader'

export type {
  PackageClampMode,
  PackageNwbRecording,
  PackageNwbSweepRef,
  PackageNwbSweepSamples,
} from './packageNwbIcephys'

export { scaleSiToDisplay }

type H5WasmModule = {
  ready: Promise<{ FS: { writeFile: (path: string, data: Uint8Array) => void; unlink: (path: string) => void } }>
  File: new (path: string, mode: string) => H5File
}

let h5wasmPromise: Promise<H5WasmModule> | null = null

async function loadH5Wasm(): Promise<H5WasmModule> {
  if (!h5wasmPromise) {
    h5wasmPromise = import('h5wasm').then(async (mod) => {
      const h5wasm = (mod.default ?? mod) as H5WasmModule
      await h5wasm.ready
      return h5wasm
    })
  }
  return h5wasmPromise
}

type BytesBackend = {
  kind: 'bytes'
  file: H5File
  vfsPath: string
  fs: { unlink: (path: string) => void }
}

type RangeBackend = {
  kind: 'range'
  session: NwbRangeSession
}

/**
 * Open an icephys NWB for plotting.
 *
 * Order: Cache API hit → full-file open on the page thread. Otherwise http(s)
 * opens via a Range Worker (first paint after metadata + sweep 0); the same
 * Worker keeps filling byte chunks until complete or {@link close}, then writes
 * the assembled file into the Cache API. Range open failure falls back to one
 * full-file fetch + cache write.
 */
export class PackageNwbFile {
  readonly recording: PackageNwbRecording
  readonly #backend: BytesBackend | RangeBackend
  readonly #cache = new Map<number, PackageNwbSweepSamples>()
  #closed = false

  private constructor(recording: PackageNwbRecording, backend: BytesBackend | RangeBackend) {
    this.recording = recording
    this.#backend = backend
  }

  /** True after {@link close}. */
  get isClosed(): boolean {
    return this.#closed
  }

  /**
   * Open an NWB from an absolute URL (local package path or remote DANDI).
   *
   * @param url - Absolute NWB URL
   * @param resourceFetch - Fetch implementation (supports folder handles)
   * @param signal - Optional abort signal
   * @param options.assetId - Optional DANDI asset id for cache keys + contentSize
   * @param options.onRangeFallback - Called before full-file fetch after Range fails
   */
  static async open(
    url: URL,
    resourceFetch: ResourceFetch,
    signal?: AbortSignal,
    options?: {
      assetId?: string | null
      onRangeFallback?: (detail: string) => void
    },
  ): Promise<PackageNwbFile> {
    throwIfAborted(signal)
    const key = nwbCacheKey({ assetId: options?.assetId, url: url.href })
    const cached = await readNwbBytes(key)
    throwIfAborted(signal)
    if (cached && cached.byteLength > 0) {
      return PackageNwbFile.openFromBytes(cached, url.href, signal)
    }

    if (url.protocol === 'http:' || url.protocol === 'https:') {
      const assetId = options?.assetId?.trim() || null
      const fileSize = assetId ? await fetchDandiAssetContentSize(assetId, signal) : null
      throwIfAborted(signal)
      try {
        const session = await NwbRangeSession.open(url.href, key, signal, { fileSize })
        throwIfAborted(signal)
        return new PackageNwbFile(session.recording, { kind: 'range', session })
      } catch (error) {
        throwIfAborted(signal)
        if (signal?.aborted) throw abortError()
        // Range unsupported / probe failure → full download once.
        const reason = error instanceof Error ? error.message : String(error)
        console.warn('NWB Range open failed; falling back to full-file fetch.', error)
        options?.onRangeFallback?.(
          `Range unavailable; downloading full NWB (${reason})`,
        )
      }
    }

    const buffer = await fetchFullNwbBytes(url, resourceFetch, signal)
    throwIfAborted(signal)
    await writeNwbBytes(key, buffer)
    return PackageNwbFile.openFromBytes(buffer, url.href, signal)
  }

  /**
   * Open from complete bytes already in memory.
   *
   * @param buffer - Full NWB bytes
   * @param path - Display path
   * @param signal - Optional abort signal
   */
  static async openFromBytes(
    buffer: Uint8Array,
    path: string,
    signal?: AbortSignal,
  ): Promise<PackageNwbFile> {
    throwIfAborted(signal)
    const h5wasm = await loadH5Wasm()
    const { FS } = await h5wasm.ready
    throwIfAborted(signal)
    const vfsPath = `sanpy_pkg_${Date.now()}_${Math.random().toString(36).slice(2)}.nwb`
    try {
      FS.unlink(vfsPath)
    } catch {
      // absent
    }
    FS.writeFile(vfsPath, buffer)
    const file = new h5wasm.File(vfsPath, 'r')
    try {
      const recording = recordingFromHandle(file, path)
      return new PackageNwbFile(recording, { kind: 'bytes', file, vfsPath, fs: FS })
    } catch (error) {
      try {
        file.close()
      } catch {
        // ignore
      }
      try {
        FS.unlink(vfsPath)
      } catch {
        // ignore
      }
      throw error
    }
  }

  close(): void {
    if (this.#closed) return
    this.#closed = true
    this.#cache.clear()
    if (this.#backend.kind === 'range') {
      this.#backend.session.close()
      return
    }
    try {
      this.#backend.file.close()
    } catch {
      // ignore
    }
    try {
      this.#backend.fs.unlink(this.#backend.vfsPath)
    } catch {
      // ignore
    }
  }

  /**
   * Read one sweep in display units (in-memory cache after first read).
   *
   * @param sweepIndex - Zero-based sweep index
   * @param signal - Optional abort signal
   */
  async readSweep(sweepIndex: number, signal?: AbortSignal): Promise<PackageNwbSweepSamples> {
    throwIfAborted(signal)
    if (this.#closed) throw abortError('Package NWB was closed.')
    const cached = this.#cache.get(sweepIndex)
    if (cached) return cached
    let samples: PackageNwbSweepSamples
    if (this.#backend.kind === 'range') {
      samples = await this.#backend.session.readSweep(sweepIndex, signal)
    } else {
      samples = readSweepSamples(this.#backend.file, this.recording, sweepIndex)
    }
    throwIfAborted(signal)
    if (this.#closed) throw abortError('Package NWB was closed.')
    this.#cache.set(sweepIndex, samples)
    return samples
  }
}

/** Resolve catalog ``raw_nwb_relpath`` (may include ``..``) against the package root. */
export function resolvePackageNwbUrl(packageRoot: URL, rawNwbRelpath: string): URL {
  if (!rawNwbRelpath || rawNwbRelpath.startsWith('/') || rawNwbRelpath.includes('\\')) {
    throw new Error(`Invalid raw_nwb_relpath: ${JSON.stringify(rawNwbRelpath)}`)
  }
  return packageResourceUrl(packageRoot, rawNwbRelpath)
}

/**
 * Resolve the NWB open URL from catalog columns.
 *
 * Prefers absolute ``raw_nwb_url`` (Mode 1 remote DANDI). Falls back to
 * package-relative ``raw_nwb_relpath``.
 *
 * @param packageRoot - URL of the ``sanpy/`` package root
 * @param options.rawNwbUrl - Absolute https URL when present
 * @param options.rawNwbRelpath - Package-relative path when present
 */
export function resolvePackageNwbSource(
  packageRoot: URL,
  options: { rawNwbUrl?: string | null; rawNwbRelpath?: string | null },
): URL | null {
  const absolute = options.rawNwbUrl?.trim()
  if (absolute) {
    try {
      const url = new URL(absolute)
      if (url.protocol === 'http:' || url.protocol === 'https:') {
        return url
      }
    } catch {
      throw new Error(`Invalid raw_nwb_url: ${JSON.stringify(absolute)}`)
    }
    throw new Error(`raw_nwb_url must be http(s): ${JSON.stringify(absolute)}`)
  }
  const rel = options.rawNwbRelpath?.trim()
  if (rel) {
    return resolvePackageNwbUrl(packageRoot, rel)
  }
  return null
}

async function fetchFullNwbBytes(
  url: URL,
  resourceFetch: ResourceFetch,
  signal: AbortSignal | undefined,
): Promise<Uint8Array> {
  throwIfAborted(signal)
  const response = await resourceFetch(url, signal ? { signal } : undefined)
  throwIfAborted(signal)
  if (!response.ok) {
    throw new Error(`Could not load NWB ${url.href}: HTTP ${response.status}`)
  }
  const buffer = new Uint8Array(await response.arrayBuffer())
  throwIfAborted(signal)
  return buffer
}
