import { afterEach, describe, expect, it, vi } from 'vitest'
import { neurosiftSweepUrl } from '../src/data/neurosiftLinks'
import { loadDandiset, parseDandisetInput } from '../src/data/dandisetLoader'

describe('Dandiset catalog', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('preserves leading zeros and explicit versions including public drafts', () => {
    expect(parseDandisetInput('001261')).toEqual({ id: '001261' })
    expect(parseDandisetInput('DANDI:002029')).toEqual({ id: '002029' })
    expect(parseDandisetInput('DANDI:001545/0.250809.1653'))
      .toEqual({ id: '001545', version: '0.250809.1653' })
    expect(parseDandisetInput('https://dandiarchive.org/dandiset/001545/0.250809.1653'))
      .toEqual({ id: '001545', version: '0.250809.1653' })
    expect(parseDandisetInput('https://dandiarchive.org/dandiset/002029/draft'))
      .toEqual({ id: '002029', version: 'draft' })
    expect(parseDandisetInput('https://dandiarchive.org/dandiset/001261/draft/files?location='))
      .toEqual({ id: '001261', version: 'draft' })
    expect(parseDandisetInput('https://dandiarchive.org/dandiset/001261/0.250917.2023'))
      .toEqual({ id: '001261', version: '0.250917.2023' })
  })

  it.each([
    [null, 'draft'],
    [{ version: '0.250917.2023' }, '0.250917.2023'],
  ])('uses the draft only when no published version is available', async (published, version) => {
    const fetch = vi.fn(async (url: URL) => Response.json(
      url.pathname.endsWith('/002029/')
        ? { embargo_status: 'OPEN', most_recent_published_version: published, draft_version: { version: 'draft' } }
        : { next: null, results: [] },
    ))
    vi.stubGlobal('fetch', fetch)
    expect((await loadDandiset('DANDI:002029')).version).toBe(version)
    expect(fetch.mock.calls[1]?.[0].pathname).toBe(`/api/dandisets/002029/versions/${version}/assets/`)
  })

  it('keeps asset metadata from the listing and skips non-HDF5 files', async () => {
    const endpoint = 'https://api.dandiarchive.org/api/dandisets/001261/versions/0.250917.2023/assets/'
    const fetch = vi.fn(async (url: URL) => Response.json(
      url.pathname.endsWith('/001261/')
        ? { embargo_status: 'OPEN', most_recent_published_version: { version: '0.250917.2023' } }
        : url.searchParams.has('page')
          ? { next: null, results: [{ asset_id: 'zarr', path: 'other.nwb', blob: null }] }
          : {
              next: `${endpoint}?page=2`,
              results: [{
                asset_id: 'asset', path: 'sub-CG134/test.nwb', size: 123, blob: 'blob',
                metadata: {
                  contentUrl: ['https://dandiarchive.s3.amazonaws.com/blobs/a'],
                  wasAttributedTo: [{
                    schemaKey: 'Participant', identifier: 'CG134',
                    species: { name: 'House mouse' }, sex: { name: 'Female' }, age: { value: 'P6W' },
                  }],
                  variableMeasured: [{ value: 'CurrentClampSeries' }],
                },
              }],
            },
    ))
    vi.stubGlobal('fetch', fetch)
    const catalog = await loadDandiset('001261')
    expect(catalog.catalogRows).toHaveLength(1)
    expect(catalog.assets.get('asset')).toMatchObject({
      row: {
        size: 123, raw_nwb_url: 'https://dandiarchive.s3.amazonaws.com/blobs/a',
        subject: 'CG134', species: 'House mouse', sex: 'Female', age: 'P6W',
        recording_mode: 'Current clamp', sweeps: null, sample_rate: null,
      },
      experimentalMetadata: { Subject: 'CG134' },
    })
    const fileLink = new URL(String(catalog.catalogRows[0]?.neurosift_url))
    expect(fileLink.origin + fileLink.pathname).toBe('https://neurosift.app/nwb')
    expect(Object.fromEntries(fileLink.searchParams)).toEqual({
      url: 'https://api.dandiarchive.org/api/assets/asset/download/',
      dandisetId: '001261',
      dandisetVersion: '0.250917.2023',
    })
    const sweepLink = new URL(neurosiftSweepUrl(fileLink.href, 'response 001')!)
    expect(sweepLink.searchParams.get('tab')).toBe('/acquisition/response 001')
    expect(fetch.mock.calls.slice(1).map(([url]) => url.searchParams.get('metadata')))
      .toEqual(['true', 'true'])
  })
})
