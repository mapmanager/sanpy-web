import { describe, expect, it } from 'vitest'
import { catalogNeurosiftUrl, neurosiftSweepUrl } from '../src/data/neurosiftLinks'

describe('catalogNeurosiftUrl', () => {
  it('accepts absolute http(s) Neurosift links', () => {
    const href =
      'https://neurosift.app/nwb?url=https://api.dandiarchive.org/api/assets/abc/download/&dandisetId=001261&dandisetVersion=0.250917.2023'
    expect(catalogNeurosiftUrl(href)).toBe(href)
  })

  it('rejects empty or non-http values', () => {
    expect(catalogNeurosiftUrl('')).toBeNull()
    expect(catalogNeurosiftUrl('ftp://example.test/x')).toBeNull()
  })
})

describe('neurosiftSweepUrl', () => {
  it('adds an acquisition tab query param', () => {
    const file =
      'https://neurosift.app/nwb?url=https://api.dandiarchive.org/api/assets/abc/download/&dandisetId=001261&dandisetVersion=0.250917.2023'
    const href = neurosiftSweepUrl(file, 'constant_response_014')
    expect(href).toContain('tab=%2Facquisition%2Fconstant_response_014')
    expect(href).toContain('dandisetId=001261')
  })
})
