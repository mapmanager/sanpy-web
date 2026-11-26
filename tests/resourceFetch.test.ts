import { describe, expect, it, vi } from 'vitest'
import { createDirectoryFetch } from '../src/data/resourceFetch'

describe('createDirectoryFetch', () => {
  it('forwards absolute remote URLs to global fetch', async () => {
    const remote = 'https://dandiarchive.s3.amazonaws.com/blobs/example.nwb'
    const fetchMock = vi.fn(async () => new Response('remote-bytes', { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)

    const directoryFetch = createDirectoryFetch(
      {} as FileSystemDirectoryHandle,
      new URL('https://local.sanpy/export/'),
    )
    const response = await directoryFetch(remote)
    expect(response.status).toBe(200)
    expect(await response.text()).toBe('remote-bytes')
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [firstArg] = fetchMock.mock.calls[0] as unknown as [Request]
    expect(firstArg).toBeInstanceOf(Request)
    expect(firstArg.url).toBe(remote)

    vi.unstubAllGlobals()
  })
})
