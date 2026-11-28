/**
 * Page-thread RPC client for {@link ./nwbRangeWorker}.
 */

import { abortError, isAbortError, throwIfAborted } from './abortError'
import { writeNwbBytes } from './nwbByteCache'
import type { PackageNwbRecording, PackageNwbSweepSamples } from './packageNwbIcephys'
import type { NwbRangeRequest, NwbRangeResponse } from './nwbRangeWorker'

export type NwbDownloadUpdate =
  | { state: 'downloading'; done: number; total: number }
  | { state: 'saving' | 'cached' | 'cache-failed' }
  | { state: 'download-failed'; error: string }

interface Pending {
  resolve: (value: NwbRangeResponse & { ok: true }) => void
  reject: (error: Error) => void
}

/**
 * One remote NWB held open in a dedicated Worker (Range + background fill).
 */
export class NwbRangeSession {
  readonly recording: PackageNwbRecording
  readonly fileSize: number
  readonly openBytes: number
  readonly reader: 'lindi' | 'direct-range'
  readonly fallbackReason?: string
  readonly #worker: Worker
  readonly #pending = new Map<number, Pending>()
  #nextId: number
  #closed = false

  private constructor(
    worker: Worker,
    recording: PackageNwbRecording,
    fileSize: number,
    openBytes: number,
    reader: NwbRangeSession['reader'],
    fallbackReason: string | undefined,
    nextId: number,
    cacheKey: string | null,
    onDownloadUpdate?: (update: NwbDownloadUpdate) => void,
  ) {
    this.#worker = worker
    this.recording = recording
    this.fileSize = fileSize
    this.openBytes = openBytes
    this.reader = reader
    this.fallbackReason = fallbackReason
    this.#nextId = nextId
    this.#worker.onmessage = (event: MessageEvent<NwbRangeResponse>) => {
      if (this.#closed) return
      const data = event.data
      if ('id' in data) {
        this.#onMessage(data)
      } else if (data.type === 'fillProgress') {
        onDownloadUpdate?.({ state: 'downloading', done: data.done, total: fileSize })
      } else if (data.type === 'fillFailed') {
        onDownloadUpdate?.({ state: 'download-failed', error: data.error })
      } else if (cacheKey) {
        onDownloadUpdate?.({ state: 'saving' })
        void writeNwbBytes(cacheKey, data.bytes).then((saved) => {
          if (!this.#closed) onDownloadUpdate?.({ state: saved ? 'cached' : 'cache-failed' })
        })
      }
    }
    this.#worker.onerror = (event) => {
      this.#rejectAll(new Error(event.message || 'NWB Range Worker failed.'))
    }
  }

  /** True after {@link close}. */
  get isClosed(): boolean {
    return this.#closed
  }

  /**
   * Open a remote NWB via Range in a Worker; starts background fill to Cache.
   *
   * @param url - Absolute http(s) NWB URL
   * @param cacheKey - Cache API key for fill-complete write, or null to skip
   * @param signal - Abort open (terminates the Worker)
   * @param options.fileSize - Known total bytes (skips Content-Range probe)
   */
  static async open(
    url: string,
    cacheKey: string | null,
    signal?: AbortSignal,
    options?: {
      fileSize?: number | null
      lindi?: { url: string; assetId: string }
      onDownloadUpdate?: (update: NwbDownloadUpdate) => void
    },
  ): Promise<NwbRangeSession> {
    throwIfAborted(signal)
    const worker = new Worker(new URL('./nwbRangeWorker.ts', import.meta.url), {
      type: 'module',
    })
    const pending = new Map<number, Pending>()
    let nextId = 1
    let settled = false

    const terminate = (): void => {
      worker.terminate()
      for (const [, item] of pending) {
        item.reject(abortError('Range NWB session closed.'))
      }
      pending.clear()
    }

    const onAbort = (): void => {
      if (!settled) terminate()
    }
    signal?.addEventListener('abort', onAbort, { once: true })

    worker.onmessage = (event: MessageEvent<NwbRangeResponse>) => {
      const data = event.data
      if (!('id' in data)) return
      const item = pending.get(data.id)
      if (!item) return
      pending.delete(data.id)
      if (data.ok) item.resolve(data)
      else item.reject(new Error(data.error))
    }
    worker.onerror = () => {
      if (settled) return
      const item = pending.get(1)
      item?.reject(new Error('NWB Range Worker failed.'))
    }

    try {
      const openId = nextId
      nextId += 1
      const openPromise = new Promise<NwbRangeResponse & { ok: true; type: 'open' }>((resolve, reject) => {
        pending.set(openId, {
          resolve: (value) => {
            if (value.type !== 'open') {
              reject(new Error('Unexpected Range Worker response.'))
              return
            }
            resolve(value)
          },
          reject,
        })
      })
      worker.postMessage({
        id: openId,
        type: 'open',
        url,
        fileSize: options?.fileSize ?? null,
        lindi: options?.lindi,
      } satisfies NwbRangeRequest)
      const opened = await openPromise
      throwIfAborted(signal)
      settled = true
      signal?.removeEventListener('abort', onAbort)
      const session = new NwbRangeSession(
        worker,
        opened.recording,
        opened.fileSize,
        opened.openBytes,
        opened.reader,
        opened.fallbackReason,
        nextId,
        cacheKey,
        options?.onDownloadUpdate,
      )
      options?.onDownloadUpdate?.({
        state: 'downloading',
        done: opened.availableBytes,
        total: opened.fileSize,
      })
      return session
    } catch (error) {
      signal?.removeEventListener('abort', onAbort)
      if (!settled) terminate()
      if (isAbortError(error) || signal?.aborted) throw abortError()
      throw error
    }
  }

  /**
   * Read one sweep in display units.
   *
   * @param sweepIndex - Zero-based sweep index
   * @param signal - Optional abort signal
   */
  async readSweep(sweepIndex: number, signal?: AbortSignal): Promise<PackageNwbSweepSamples> {
    throwIfAborted(signal)
    if (this.#closed) throw abortError('Package NWB was closed.')
    const id = this.#nextId
    this.#nextId += 1
    const response = await new Promise<NwbRangeResponse & { ok: true }>((resolve, reject) => {
      const onAbort = (): void => {
        this.#pending.delete(id)
        reject(abortError())
      }
      signal?.addEventListener('abort', onAbort, { once: true })
      this.#pending.set(id, {
        resolve: (value) => {
          signal?.removeEventListener('abort', onAbort)
          resolve(value)
        },
        reject: (error) => {
          signal?.removeEventListener('abort', onAbort)
          reject(error)
        },
      })
      try {
        this.#worker.postMessage({
          id,
          type: 'readSweep',
          sweepIndex,
        } satisfies NwbRangeRequest)
      } catch (error) {
        signal?.removeEventListener('abort', onAbort)
        this.#pending.delete(id)
        reject(error instanceof Error ? error : new Error(String(error)))
      }
    })
    if (response.type !== 'readSweep') {
      throw new Error('Unexpected Range Worker response.')
    }
    return { response: response.response, command: response.command }
  }

  /** Abort background fill and terminate the Worker. */
  close(): void {
    if (this.#closed) return
    this.#closed = true
    try {
      this.#worker.postMessage({
        id: this.#nextId,
        type: 'close',
      } satisfies NwbRangeRequest)
      this.#nextId += 1
    } catch {
      // ignore
    }
    this.#worker.terminate()
    this.#rejectAll(abortError('Range NWB session closed.'))
  }

  #onMessage(data: NwbRangeResponse): void {
    if (!('id' in data)) return
    const item = this.#pending.get(data.id)
    if (!item) return
    this.#pending.delete(data.id)
    if (data.ok) item.resolve(data)
    else item.reject(new Error(data.error))
  }

  #rejectAll(error: Error): void {
    for (const [, item] of this.#pending) item.reject(error)
    this.#pending.clear()
  }
}
