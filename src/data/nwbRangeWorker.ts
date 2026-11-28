/**
 * Worker: h5wasm icephys open over HTTP Range + background chunk fill.
 *
 * Sync Range I/O stays off the page thread. When fill completes, full bytes are
 * written to the Cache API under the open ``cacheKey`` (no mid-session backend
 * swap — this Worker remains the live reader until close).
 */

import { FS, File as H5File, ready } from 'h5wasm'

import { resolveNwbBlobUrl } from './nwbDandiUrl'
import { writeNwbBytes } from './nwbByteCache'
import {
  readSweepSamples,
  recordingFromHandle,
  type H5File as PackageH5File,
  type PackageNwbRecording,
  type PackageNwbSweepSamples,
} from './packageNwbIcephys'
import { mountRangeFile, type RangeFilesystem, type RangeMount } from './nwbRangeMount'

export type NwbRangeRequest =
  | {
      id: number
      type: 'open'
      url: string
      cacheKey: string | null
      /** Known total bytes when CORS hides Content-Range (e.g. DANDI). */
      fileSize?: number | null
    }
  | { id: number; type: 'readSweep'; sweepIndex: number }
  | { id: number; type: 'close' }

export type NwbRangeResponse =
  | {
      id: number
      ok: true
      type: 'open'
      recording: PackageNwbRecording
      fileSize: number
      openBytes: number
    }
  | {
      id: number
      ok: true
      type: 'readSweep'
      response: Float64Array
      command: Float64Array | null
    }
  | { id: number; ok: true; type: 'close' }
  | { id: number; ok: false; error: string }
  | { type: 'fillComplete'; cacheKey: string; fileSize: number }

interface WorkerFilesystem extends RangeFilesystem {
  // h5wasm FS shape used for createFile / unlink only
}

interface SessionState {
  file: PackageH5File
  mount: RangeMount
  recording: PackageNwbRecording
  cacheKey: string | null
  sweepCache: Map<number, PackageNwbSweepSamples>
  fillController: AbortController
}

let session: SessionState | null = null
let queue: Promise<void> = Promise.resolve()

function enqueue(task: () => Promise<void>): void {
  queue = queue.then(task, task)
}

function post(message: NwbRangeResponse, transfer: Transferable[] = []): void {
  ;(self as unknown as { postMessage: (msg: unknown, transfer?: Transferable[]) => void }).postMessage(
    message,
    transfer,
  )
}

self.onmessage = (event: MessageEvent<NwbRangeRequest>) => {
  const request = event.data
  enqueue(async () => {
    try {
      if (request.type === 'open') {
        await handleOpen(request)
        return
      }
      if (request.type === 'readSweep') {
        handleReadSweep(request)
        return
      }
      if (request.type === 'close') {
        handleClose(request.id)
      }
    } catch (error) {
      post({
        id: request.id,
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      })
    }
  })
}

async function handleOpen(
  request: Extract<NwbRangeRequest, { type: 'open' }>,
): Promise<void> {
  disposeSession()
  const module = await ready
  const filesystem = (module.FS ?? FS) as unknown as WorkerFilesystem
  if (!filesystem) throw new Error('HDF5 filesystem is unavailable')

  const blobUrl = await resolveNwbBlobUrl(request.url)
  const vfsPath = `/sanpy-range-${request.id}-${Date.now()}.nwb`
  const mount = mountRangeFile(filesystem, vfsPath, blobUrl, {
    fileSize: request.fileSize,
  })
  let file: PackageH5File | null = null
  try {
    file = new H5File(vfsPath, 'r') as unknown as PackageH5File
    const recording = recordingFromHandle(file, request.url)
    const fillController = new AbortController()
    const state: SessionState = {
      file,
      mount,
      recording,
      cacheKey: request.cacheKey,
      sweepCache: new Map(),
      fillController,
    }
    session = state
    // Force the byte ranges needed for sweep 0 before first paint returns.
    const first = readSweepSamples(file, recording, 0)
    state.sweepCache.set(0, first)
    const openBytes = mount.bytesTransferred()
    if (mount.fileSize > 64 * 1024 && openBytes >= mount.fileSize) {
      throw new Error('Range open downloaded the whole file while reading the header.')
    }
    post({
      id: request.id,
      ok: true,
      type: 'open',
      recording,
      fileSize: mount.fileSize,
      openBytes,
    })
    void runBackgroundFill(state)
  } catch (error) {
    session = null
    if (file) {
      try {
        ;(file as unknown as { close: () => void }).close()
      } catch {
        // ignore
      }
    }
    mount.close()
    throw error
  }
}

function handleReadSweep(request: Extract<NwbRangeRequest, { type: 'readSweep' }>): void {
  const state = session
  if (!state) throw new Error('No Range NWB session is open.')
  let samples = state.sweepCache.get(request.sweepIndex)
  if (!samples) {
    samples = readSweepSamples(state.file, state.recording, request.sweepIndex)
    state.sweepCache.set(request.sweepIndex, samples)
  }
  // Copy before transfer so the worker sweep cache keeps usable arrays.
  const response = samples.response.slice()
  const command = samples.command ? samples.command.slice() : null
  const transfer: Transferable[] = [response.buffer]
  if (command) transfer.push(command.buffer)
  post(
    {
      id: request.id,
      ok: true,
      type: 'readSweep',
      response,
      command,
    },
    transfer,
  )
}

function handleClose(id: number): void {
  disposeSession()
  post({ id, ok: true, type: 'close' })
}

async function runBackgroundFill(state: SessionState): Promise<void> {
  try {
    await state.mount.fillRemaining(state.fillController.signal)
    if (state.fillController.signal.aborted || session !== state) return
    if (!state.mount.isComplete()) return
    const bytes = state.mount.assembleBytes()
    if (state.cacheKey) {
      await writeNwbBytes(state.cacheKey, bytes)
      if (session === state) {
        post({ type: 'fillComplete', cacheKey: state.cacheKey, fileSize: bytes.byteLength })
      }
    }
  } catch {
    // Fill errors must not tear down a live plot session.
  }
}

function disposeSession(): void {
  const state = session
  session = null
  if (!state) return
  state.fillController.abort()
  state.sweepCache.clear()
  try {
    ;(state.file as unknown as { close: () => void }).close()
  } catch {
    // ignore
  }
  state.mount.close()
}
