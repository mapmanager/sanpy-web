import { describe, expect, it } from 'vitest'
import { collectionQueryParam } from '../src/data/collectionQueryParam'

describe('collectionQueryParam', () => {
  it('returns null when the param is absent or blank', () => {
    expect(collectionQueryParam('http://localhost:5173/')).toBeNull()
    expect(collectionQueryParam('http://localhost:5173/?collection=')).toBeNull()
    expect(collectionQueryParam('http://localhost:5173/?collection=%20')).toBeNull()
  })

  it('returns a normalized absolute http(s) URL', () => {
    expect(
      collectionQueryParam(
        'http://localhost:5173/?collection=https://data.mapmanager.net/sanpy-web/datasets/001261_dandi_export',
      ),
    ).toBe('https://data.mapmanager.net/sanpy-web/datasets/001261_dandi_export/')
    expect(
      collectionQueryParam(
        'http://localhost:5173/?collection=http://example.test/pkg/',
      ),
    ).toBe('http://example.test/pkg/')
  })

  it('rejects non-http protocols and malformed values', () => {
    expect(() => collectionQueryParam('http://localhost:5173/?collection=ftp://example.test/x')).toThrow(
      /Unsupported collection URL protocol/,
    )
    expect(() => collectionQueryParam('http://localhost:5173/?collection=not a url')).toThrow(
      /Invalid collection URL/,
    )
  })
})
