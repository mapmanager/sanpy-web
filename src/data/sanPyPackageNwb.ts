/** Browser NWB reader for ``sanpy-package`` icephys files (h5wasm). */

import { abortError, isAbortError, throwIfAborted } from './abortError'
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
 * Prefer a complete cached file. In development, ?nwbRange=1 enables
 * the experimental Range reader for remote DANDI assets with a known size.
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
   * Open a remote DANDI NWB or its complete browser-cached copy.
   *
   * @param url - Absolute NWB URL
   * @param signal - Optional abort signal
   * @param options.assetId - Optional DANDI asset id for stable cache keys
   * @param options.onDownloadStatus - Reports the active transport
   */
  static async open(
    url: URL,
    signal?: AbortSignal,
    options?: {
      assetId?: string | null
      onDownloadStatus?: (detail: string) => void
    },
  ): Promise<PackageNwbFile> {
    throwIfAborted(signal)
    resolvePackageNwbSource(url.href)
    const key = nwbCacheKey({ assetId: options?.assetId, url: url.href })
    const cached = await readNwbBytes(key)
    throwIfAborted(signal)
    if (cached && cached.byteLength > 0) {
      return PackageNwbFile.openFromBytes(cached, url.href, signal)
    }

    if (
      import.meta.env.DEV &&
      new URLSearchParams(globalThis.location?.search).get('nwbRange') === '1' &&
      options?.assetId
    ) {
      options.onDownloadStatus?.('Opening NWB with byte ranges…')
      const fileSize = await fetchDandiAssetContentSize(options.assetId, signal, {
        sandbox: url.hostname === 'api.sandbox.dandiarchive.org',
      })
      throwIfAborted(signal)
      if (fileSize) {
        try {
          const session = await NwbRangeSession.open(url.href, key, signal, { fileSize })
          return new PackageNwbFile(session.recording, { kind: 'range', session })
        } catch (error) {
          throwIfAborted(signal)
          if (isAbortError(error)) throw error
          console.warn('NWB Range open failed. Falling back to a full download.', error)
        }
      }
    }

    options?.onDownloadStatus?.('Downloading full NWB…')

    const buffer = await fetchFullNwbBytes(url, signal)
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

/** Resolve the catalog's absolute DANDI NWB URL. */
export function resolvePackageNwbSource(rawNwbUrl: unknown): URL | null {
  if (typeof rawNwbUrl !== 'string' || !rawNwbUrl.trim()) return null
  const url = URL.canParse(rawNwbUrl) ? new URL(rawNwbUrl) : null
  if (
    url?.protocol === 'https:' &&
    (url.hostname === 'dandiarchive.s3.amazonaws.com' ||
      url.hostname === 'api.dandiarchive.org' ||
      url.hostname === 'api.sandbox.dandiarchive.org')
  ) return url
  throw new Error('raw_nwb_url must be an absolute HTTPS DANDI URL.')
}

async function fetchFullNwbBytes(
  url: URL,
  signal: AbortSignal | undefined,
): Promise<Uint8Array> {
  throwIfAborted(signal)
  const response = await fetch(url, { signal })
  throwIfAborted(signal)
  if (!response.ok) {
    throw new Error(`Could not load NWB ${url.href}: HTTP ${response.status}`)
  }
  const buffer = new Uint8Array(await response.arrayBuffer())
  throwIfAborted(signal)
  return buffer
}
