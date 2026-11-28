/**
 * Mount a remote NWB as an h5wasm VFS file backed by HTTP Range GETs.
 *
 * Sync XHR is required inside ``stream_ops.read`` (h5wasm cannot await). This
 * module must run only in a Worker. Background fill uses async ``fetch`` into
 * the same chunk map so later reads hit memory; when every chunk is present the
 * assembled bytes can be written to the Cache API (main or Worker).
 */

/** Block size for synchronous HDF5 reads. */
export const NWB_RANGE_CHUNK = 100 * 1024
const FILL_BATCH_BLOCKS = 10

export interface RangeFilesystem {
  createFile(
    parent: string,
    name: string,
    properties: { contents: Uint8Array },
    canRead: boolean,
    canWrite: boolean,
  ): RangeFsNode
  unlink(path: string): void
}

interface RangeFsNode {
  contents: unknown
  usedBytes?: number
  stream_ops: {
    read: (
      stream: unknown,
      buffer: Uint8Array,
      offset: number,
      length: number,
      position: number,
    ) => number
  }
}

export interface RangeMount {
  /** Total file size in bytes. */
  readonly fileSize: number
  /** Bytes transferred via Range so far (sync + async). */
  bytesTransferred: () => number
  /** Unique bytes available locally, excluding overlapping requests. */
  bytesAvailable: () => number
  /** True when every chunk index is present in the map. */
  isComplete: () => boolean
  /** Fetch missing chunks with ``fetch`` until complete or aborted. */
  fillRemaining: (signal?: AbortSignal, onProgress?: (done: number) => void) => Promise<void>
  readBytes: (offset: number, length: number, signal?: AbortSignal) => Promise<Uint8Array>
  /** Assemble a contiguous copy when {@link isComplete}. */
  assembleBytes: () => Uint8Array<ArrayBuffer>
  close: () => void
}

/**
 * Parse ``Content-Range: bytes start-end/total`` total length.
 *
 * @param header - Raw Content-Range header value
 * @returns Total length, or null when absent/invalid
 */
export function parseContentRangeTotal(header: string | null): number | null {
  if (!header) return null
  const match = /bytes\s+\d+-\d+\/(\d+)/i.exec(header.trim())
  if (!match) return null
  const total = Number(match[1])
  return Number.isInteger(total) && total > 0 ? total : null
}

/**
 * Mount ``filename`` and serve reads via HTTP Range into a chunk map.
 *
 * @param filesystem - h5wasm FS-like createFile/unlink
 * @param filename - Absolute VFS path (for example ``/remote.nwb``)
 * @param url - Absolute blob URL that accepts Range GETs
 * @param options.fileSize - Known total bytes (skips Content-Range probe; needed
 *   when CORS hides ``Content-Range``, e.g. DANDI S3)
 */
export function mountRangeFile(
  filesystem: RangeFilesystem,
  filename: string,
  url: string,
  options?: { fileSize?: number | null },
): RangeMount {
  const known = options?.fileSize
  const fileSize =
    typeof known === 'number' && Number.isInteger(known) && known > 0
      ? known
      : probeFileSize(url)
  const chunks = new Map<number, Uint8Array>()
  const pendingBlocks = new Map<number, Promise<void>>()
  let transferred = 0
  const chunkCount = Math.ceil(fileSize / NWB_RANGE_CHUNK)

  const slash = filename.lastIndexOf('/')
  const parent = slash <= 0 ? '/' : filename.slice(0, slash)
  const name = filename.slice(slash + 1)
  const node = filesystem.createFile(parent, name, { contents: new Uint8Array(0) }, true, false)
  node.contents = {
    length: fileSize,
    get(index: number): number {
      const chunk = loadSync(Math.floor(index / NWB_RANGE_CHUNK))
      return chunk[index % NWB_RANGE_CHUNK] ?? 0
    },
  }
  Object.defineProperty(node, 'usedBytes', { get: () => fileSize })
  node.stream_ops = Object.assign({}, node.stream_ops, {
    read(
      _stream: unknown,
      buffer: Uint8Array,
      offset: number,
      lengthToRead: number,
      position: number,
    ): number {
      if (position >= fileSize) return 0
      const end = Math.min(position + lengthToRead, fileSize)
      let copied = 0
      let cursor = position
      while (cursor < end) {
        const chunk = loadSync(Math.floor(cursor / NWB_RANGE_CHUNK))
        const start = cursor % NWB_RANGE_CHUNK
        const count = Math.min(chunk.length - start, end - cursor)
        buffer.set(chunk.subarray(start, start + count), offset + copied)
        copied += count
        cursor += count
      }
      return copied
    },
  })

  return {
    fileSize,
    bytesTransferred: () => transferred,
    bytesAvailable,
    isComplete: () => chunks.size >= chunkCount,
    fillRemaining,
    readBytes,
    assembleBytes,
    close() {
      try {
        filesystem.unlink(filename)
      } catch {
        // already gone
      }
    },
  }

  function loadSync(index: number): Uint8Array {
    const cached = chunks.get(index)
    if (cached) return cached
    const start = index * NWB_RANGE_CHUNK
    const end = Math.min(start + NWB_RANGE_CHUNK, fileSize) - 1
    const chunk = readRangeSync(url, start, end)
    chunks.set(index, chunk)
    return chunk
  }

  function bytesAvailable(): number {
    const tail = chunks.get(chunkCount - 1)
    return tail ? (chunks.size - 1) * NWB_RANGE_CHUNK + tail.byteLength : chunks.size * NWB_RANGE_CHUNK
  }

  async function fillRemaining(signal?: AbortSignal, onProgress?: (done: number) => void): Promise<void> {
    let index = 0
    while (index < chunkCount && !signal?.aborted) {
      const pending = pendingBlocks.get(index)
      if (pending) await pending
      if (chunks.has(index)) {
        index += 1
        continue
      }
      const first = index
      const limit = Math.min(first + FILL_BATCH_BLOCKS, chunkCount)
      while (index < limit && !chunks.has(index) && !pendingBlocks.has(index)) index += 1
      await loadBatch(first, index, signal)
      if (!signal?.aborted) onProgress?.(bytesAvailable())
    }
  }

  function loadBatch(first: number, limit: number, signal?: AbortSignal): Promise<void> {
    const start = first * NWB_RANGE_CHUNK
    const end = Math.min(limit * NWB_RANGE_CHUNK, fileSize) - 1
    const pending = readRangeAsync(url, start, end, signal).then((batch) => {
      transferred += batch.byteLength
      for (let block = first; block < limit; block += 1) {
        const offset = (block - first) * NWB_RANGE_CHUNK
        if (!chunks.has(block)) chunks.set(block, batch.subarray(offset, offset + NWB_RANGE_CHUNK))
      }
    }).finally(() => {
      for (let block = first; block < limit; block += 1) pendingBlocks.delete(block)
    })
    for (let block = first; block < limit; block += 1) pendingBlocks.set(block, pending)
    return pending
  }

  async function readBytes(offset: number, length: number, signal?: AbortSignal): Promise<Uint8Array> {
    const first = Math.floor(offset / NWB_RANGE_CHUNK)
    const limit = Math.ceil((offset + length) / NWB_RANGE_CHUNK)
    const reads = new Set<Promise<void>>()
    for (let block = first; block < limit;) {
      const pending = pendingBlocks.get(block)
      if (pending) reads.add(pending)
      if (pending || chunks.has(block)) {
        block += 1
        continue
      }
      const start = block++
      while (block < limit && !chunks.has(block) && !pendingBlocks.has(block)) block += 1
      reads.add(loadBatch(start, block, signal))
    }
    await Promise.all(reads)
    const bytes = new Uint8Array(length)
    for (let block = first; block < limit; block += 1) {
      const chunk = chunks.get(block)!
      const position = block * NWB_RANGE_CHUNK - offset
      const start = Math.max(0, -position)
      bytes.set(chunk.subarray(start, Math.min(chunk.length, length - position)), Math.max(0, position))
    }
    return bytes
  }

  function assembleBytes(): Uint8Array<ArrayBuffer> {
    if (chunks.size < chunkCount) {
      throw new Error('Cannot assemble NWB bytes before Range fill completes.')
    }
    const out = new Uint8Array(fileSize)
    for (let index = 0; index < chunkCount; index += 1) {
      const chunk = chunks.get(index)
      if (!chunk) throw new Error(`Missing Range chunk ${index}`)
      out.set(chunk, index * NWB_RANGE_CHUNK)
    }
    return out
  }

  function readRangeSync(blobUrl: string, start: number, end: number): Uint8Array {
    const requested = end - start + 1
    const xhr = new XMLHttpRequest()
    xhr.open('GET', blobUrl, false)
    xhr.responseType = 'arraybuffer'
    xhr.setRequestHeader('Range', `bytes=${start}-${end}`)
    xhr.send()
    if (xhr.status === 0) throw new Error('The blob did not allow a Range read.')
    if (xhr.status !== 206 && xhr.status !== 200) {
      throw new Error(`Range read failed (${xhr.status}).`)
    }
    if (!(xhr.response instanceof ArrayBuffer)) {
      throw new Error('Range read returned no bytes.')
    }
    const bytes = new Uint8Array(xhr.response)
    if (xhr.status === 200 && bytes.byteLength !== requested) {
      throw new Error('Server ignored Range and returned a different size.')
    }
    if (xhr.status === 206 && bytes.byteLength !== requested) {
      throw new Error('Range response size mismatch.')
    }
    if (xhr.status === 200 && bytes.byteLength === fileSize && fileSize > NWB_RANGE_CHUNK) {
      throw new Error('Server ignored Range and returned the whole file.')
    }
    transferred += bytes.byteLength
    return bytes
  }
}

async function readRangeAsync(
  blobUrl: string,
  start: number,
  end: number,
  signal?: AbortSignal,
): Promise<Uint8Array> {
  const requested = end - start + 1
  const response = await fetch(blobUrl, {
    headers: { Range: `bytes=${start}-${end}` },
    signal,
  })
  if (response.status !== 206) {
    await response.body?.cancel()
    throw new Error(`Range fetch failed (${response.status}).`)
  }
  const buffer = new Uint8Array(await response.arrayBuffer())
  if (buffer.byteLength !== requested) {
    throw new Error('Async Range response size mismatch.')
  }
  return buffer
}

/**
 * Discover file size with ``GET Range: bytes=0-0`` (S3 signed URLs reject HEAD).
 *
 * @param url - Absolute blob URL
 */
function probeFileSize(url: string): number {
  const xhr = new XMLHttpRequest()
  xhr.open('GET', url, false)
  xhr.responseType = 'arraybuffer'
  xhr.setRequestHeader('Range', 'bytes=0-0')
  xhr.send()
  if (xhr.status === 0) throw new Error('The blob did not allow a length probe.')
  if (xhr.status !== 206 && xhr.status !== 200) {
    throw new Error(`Could not probe blob length (${xhr.status}).`)
  }
  const total = parseContentRangeTotal(xhr.getResponseHeader('Content-Range'))
  if (total != null) return total
  if (xhr.status === 200 && xhr.response instanceof ArrayBuffer && xhr.response.byteLength > 0) {
    return xhr.response.byteLength
  }
  throw new Error('The blob did not provide a Content-Range total length.')
}
