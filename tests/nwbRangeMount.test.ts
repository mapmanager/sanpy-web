import { afterEach, describe, expect, it, vi } from 'vitest'
import { NwbRangeSession } from '../src/data/nwbRangeSession'
import { nwbCacheKey } from '../src/data/nwbByteCache'
import { fetchDandiAssetContentSize, isDandiApiDownloadUrl } from '../src/data/nwbDandiUrl'
import { mountRangeFile, NWB_RANGE_CHUNK, parseContentRangeTotal } from '../src/data/nwbRangeMount'

describe('nwbCacheKey', () => {
  it('uses https Cache API keys for asset and url forms', () => {
    const asset = nwbCacheKey({
      assetId: '6c35e5a1-bbbd-442e-87be-5428005e1c7b',
      url: 'https://dandiarchive.s3.amazonaws.com/blobs/a.nwb',
    })
    expect(asset.startsWith('https://')).toBe(true)
    expect(asset).toContain('/nwb/asset/')
    expect(() => new Request(asset)).not.toThrow()

    const byUrl = nwbCacheKey({
      assetId: null,
      url: 'https://example.test/file.nwb',
    })
    expect(byUrl.startsWith('https://')).toBe(true)
    expect(byUrl).toContain('/nwb/url/')
    expect(() => new Request(byUrl)).not.toThrow()
  })
})

describe('parseContentRangeTotal', () => {
  it('parses DANDI/S3 Content-Range totals', () => {
    expect(parseContentRangeTotal('bytes 0-0/17540416')).toBe(17540416)
    expect(parseContentRangeTotal('bytes 0-1023/17540416')).toBe(17540416)
  })

  it('returns null for missing or invalid headers', () => {
    expect(parseContentRangeTotal(null)).toBeNull()
    expect(parseContentRangeTotal('bytes */17540416')).toBeNull()
    expect(parseContentRangeTotal('bytes 0-0/*')).toBeNull()
  })
})

describe('isDandiApiDownloadUrl', () => {
  it('detects API download endpoints only', () => {
    expect(
      isDandiApiDownloadUrl('https://api.dandiarchive.org/api/assets/6c35e5a1-bbbd-442e-87be-5428005e1c7b/download/'),
    ).toBe(true)
    expect(
      isDandiApiDownloadUrl('https://dandiarchive.s3.amazonaws.com/blobs/a19/9c0/a199c0ca-7b3f-4b92-a301-9205f10ff1a5'),
    ).toBe(false)
  })
})

describe('fetchDandiAssetContentSize', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('returns null for non-UUID asset ids without fetching', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    expect(await fetchDandiAssetContentSize('not-a-uuid')).toBeNull()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('reads contentSize from the assets API JSON body', async () => {
    const assetId = '6c35e5a1-bbbd-442e-87be-5428005e1c7b'
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        new Response(JSON.stringify({ contentSize: 17540416 }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      ),
    )
    expect(await fetchDandiAssetContentSize(assetId)).toBe(17540416)
    expect(fetch).toHaveBeenCalledWith(
      `https://api.dandiarchive.org/api/assets/${assetId}/`,
      expect.objectContaining({ signal: undefined }),
    )
  })

  it('soft-fails when the assets API returns an error', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('missing', { status: 404 })),
    )
    expect(await fetchDandiAssetContentSize('aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee')).toBeNull()
  })
})

describe('indexed NWB reads', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('shares in-flight blocks and fills only the missing bytes', async () => {
    const size = 3 * NWB_RANGE_CHUNK + 5
    const bytes = Uint8Array.from({ length: size }, (_, index) => index % 251)
    const fetchRange = vi.fn(async (_url: string, init: RequestInit) => {
      const range = new Headers(init.headers).get('Range')!
      const [, start, end] = /^bytes=(\d+)-(\d+)$/.exec(range)!
      return new Response(bytes.slice(Number(start), Number(end) + 1), { status: 206 })
    })
    vi.stubGlobal('fetch', fetchRange)
    const mount = mountRangeFile({
      createFile: () => ({
        contents: null,
        stream_ops: { read: () => 0 },
      }),
      unlink: () => undefined,
    }, '/trace.nwb', 'https://example.test/asset', { fileSize: size })

    const start = NWB_RANGE_CHUNK + 7
    const [first, second] = await Promise.all([
      mount.readBytes(start, NWB_RANGE_CHUNK),
      mount.readBytes(start + 3, NWB_RANGE_CHUNK - 3),
    ])
    expect(fetchRange).toHaveBeenCalledTimes(1)
    expect(first).toEqual(bytes.slice(start, start + NWB_RANGE_CHUNK))
    expect(second).toEqual(first.slice(3))
    const progress: number[] = []
    await mount.fillRemaining(undefined, (done) => progress.push(done))
    expect(progress).toEqual([3 * NWB_RANGE_CHUNK, size])
    expect(fetchRange).toHaveBeenCalledTimes(3)
    expect(mount.bytesTransferred()).toBe(size)
    expect(mount.assembleBytes()).toEqual(bytes)
  })
})

describe('NWB background status', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('reports failed cache storage and keeps the sweep reader usable', async () => {
    class TestWorker {
      onmessage?: (event: { data: unknown }) => void
      emit(data: unknown) { this.onmessage?.({ data }) }
      postMessage({ id, type }: { id: number; type: string }) {
        queueMicrotask(() => {
          if (type === 'open') this.emit({
            id, ok: true, type, recording: {}, fileSize: 4, openBytes: 1, availableBytes: 1,
          })
          if (type === 'readSweep') this.emit({
            id, ok: true, type, response: Float64Array.of(42), command: null,
          })
        })
      }
      terminate() {}
    }
    const worker = new TestWorker()
    vi.stubGlobal('Worker', function () { return worker })
    vi.stubGlobal('caches', {
      open: async () => ({
        put: async () => { throw new Error('Storage quota exceeded') },
      }),
    })
    const update = vi.fn()
    const session = await NwbRangeSession.open(
      'https://example.test/asset', 'https://example.test/cache-key', undefined,
      { onDownloadUpdate: update },
    )
    try {
      expect(update).toHaveBeenLastCalledWith({ state: 'downloading', done: 1, total: 4 })
      worker.emit({ type: 'fillProgress', done: 3 })
      expect(update).toHaveBeenLastCalledWith({ state: 'downloading', done: 3, total: 4 })
      worker.emit({ type: 'fillComplete', bytes: new Uint8Array(4) })
      expect(update).toHaveBeenLastCalledWith({ state: 'saving' })
      await vi.waitFor(() => expect(update).toHaveBeenLastCalledWith({ state: 'cache-failed' }))
      expect((await session.readSweep(0)).response).toEqual(Float64Array.of(42))
    } finally {
      session.close()
    }
  })
})
