/**
 * Worker: h5wasm icephys open over HTTP Range + background chunk fill.
 *
 * Sync Range I/O stays off the page thread. The session owns persistence of
 * complete bytes so closing the worker cannot interrupt an active cache write.
 */

import { FS, File as H5File, ready } from 'h5wasm'

import { openLindiIcephys } from './nwbLindi'
import { resolveNwbBlobUrl } from './nwbDandiUrl'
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
      lindi?: { url: string; assetId: string }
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
      availableBytes: number
      reader: 'lindi' | 'direct-range'
      fallbackReason?: string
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
  | { type: 'fillProgress'; done: number }
  | { type: 'fillComplete'; bytes: Uint8Array<ArrayBuffer> }
  | { type: 'fillFailed'; error: string }

interface WorkerFilesystem extends RangeFilesystem {
  // h5wasm FS shape used for createFile / unlink only
}

interface SessionState {
  readSweep: (index: number) => Promise<PackageNwbSweepSamples>
  closeFile: () => void
  mount: RangeMount
  recording: PackageNwbRecording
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
        await handleReadSweep(request)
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
  const fillController = new AbortController()
  const getFile = () => file ??= new H5File(vfsPath, 'r') as unknown as PackageH5File
  try {
    let indexed: Awaited<ReturnType<typeof openLindiIcephys>> | undefined
    let first: PackageNwbSweepSamples | undefined
    let fallbackReason: string | undefined
    if (request.lindi) {
      try {
        indexed = await openLindiIcephys(
          request.lindi.url, request.url, request.lindi.assetId, mount.fileSize,
          (offset, length) => mount.readBytes(offset, length, fillController.signal),
          fillController.signal,
        )
        first = await indexed.readSweep(0)
      } catch (error) {
        fallbackReason = error instanceof Error ? error.message : String(error)
        indexed = undefined
      }
    }
    const recording = indexed?.recording ?? recordingFromHandle(getFile(), request.url)
    const state: SessionState = {
      mount,
      recording,
      closeFile: () => file?.close(),
      readSweep: async (index) => {
        if (indexed && !mount.isComplete()) {
          try {
            return await indexed.readSweep(index)
          } catch {
            indexed = undefined
          }
        }
        return readSweepSamples(getFile(), recording, index)
      },
      sweepCache: new Map(),
      fillController,
    }
    session = state
    state.sweepCache.set(0, first ?? await state.readSweep(0))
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
      availableBytes: mount.bytesAvailable(),
      reader: indexed ? 'lindi' : 'direct-range',
      fallbackReason,
    })
    void runBackgroundFill(state)
  } catch (error) {
    session = null
    fillController.abort()
    try { (file as PackageH5File | null)?.close() } catch { /* already closed */ }
    mount.close()
    throw error
  }
}

async function handleReadSweep(request: Extract<NwbRangeRequest, { type: 'readSweep' }>): Promise<void> {
  const state = session
  if (!state) throw new Error('No Range NWB session is open.')
  let samples = state.sweepCache.get(request.sweepIndex)
  if (!samples) {
    samples = await state.readSweep(request.sweepIndex)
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
    await state.mount.fillRemaining(state.fillController.signal, (done) => {
      post({ type: 'fillProgress', done })
    })
    if (state.fillController.signal.aborted || session !== state) return
    if (!state.mount.isComplete()) return
    const bytes = state.mount.assembleBytes()
    post({ type: 'fillComplete', bytes }, [bytes.buffer])
  } catch (error) {
    if (!state.fillController.signal.aborted && session === state) {
      post({ type: 'fillFailed', error: error instanceof Error ? error.message : String(error) })
    }
  }
}

function disposeSession(): void {
  const state = session
  session = null
  if (!state) return
  state.fillController.abort()
  state.sweepCache.clear()
  try {
    state.closeFile()
  } catch {
    // ignore
  }
  state.mount.close()
}
