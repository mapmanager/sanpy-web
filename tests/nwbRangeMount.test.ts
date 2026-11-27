import { describe, expect, it } from 'vitest'
import { isDandiApiDownloadUrl } from '../src/data/nwbDandiUrl'
import { parseContentRangeTotal } from '../src/data/nwbRangeMount'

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
