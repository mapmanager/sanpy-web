import { afterEach, describe, expect, it, vi } from 'vitest'
import { nwbCacheKey } from '../src/data/nwbByteCache'
import { fetchDandiAssetContentSize, isDandiApiDownloadUrl } from '../src/data/nwbDandiUrl'
import { parseContentRangeTotal } from '../src/data/nwbRangeMount'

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
