import * as zarr from 'zarrita'
import {
  recordingFromHandle,
  readSweepSamples,
  type H5Dataset,
  type H5File,
  type H5Group,
} from './packageNwbIcephys'

type LindiIndex = {
  refs?: Record<string, unknown>
  templates?: Record<string, string>
  generationMetadata?: { assetId?: string; assetSize?: number }
}

function object(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {}
}

type ByteReader = (offset: number, length: number) => Promise<Uint8Array>

export async function openLindiIcephys(
  sidecar: string,
  source: string,
  assetId: string,
  fileSize: number,
  readBytes: ByteReader,
  signal: AbortSignal,
) {
  const response = await fetch(sidecar, { signal: AbortSignal.any([signal, AbortSignal.timeout(12000)]) })
  if (!response.ok) throw new Error(`LINDI HTTP ${response.status}`)
  const { refs, templates, generationMetadata } = await response.json() as LindiIndex
  if (generationMetadata?.assetId !== assetId || generationMetadata.assetSize !== fileSize || !refs) {
    throw new Error('LINDI index does not match the selected DANDI asset.')
  }

  const references = refs
  const children = new Map<string, string[]>()
  for (const key of Object.keys(refs)) {
    if (!key.endsWith('/.zgroup')) continue
    const path = key.slice(0, -'/.zgroup'.length)
    const slash = path.lastIndexOf('/')
    const parent = slash < 0 ? '' : path.slice(0, slash)
    const name = path.slice(slash + 1)
    const siblings = children.get(parent) ?? []
    siblings.push(name)
    children.set(parent, siblings)
  }
  const datasets = new Map<string, H5Dataset>()
  function group(path: string): H5Group {
    return {
      attrs: object(references[`${path}/.zattrs`]),
      keys: () => children.get(path) ?? [],
      get(name) {
        const key = path ? `${path}/${name}` : name
        if (references[`${key}/.zgroup`]) return group(key)
        const metadata = object(references[`${key}/.zarray`])
        if (!Array.isArray(metadata.shape)) return undefined
        return datasets.get(key) ?? { attrs: object(references[`${key}/.zattrs`]), shape: metadata.shape, value: [] }
      },
    }
  }
  const file: H5File = { ...group(''), close() {} }
  const recording = recordingFromHandle(file, source)
  const stimulusRoot = refs['stimulus/presentation/.zgroup'] ? 'stimulus/presentation' : 'stimulus'
  const encoder = new TextEncoder()
  const store = {
    async get(path: string): Promise<Uint8Array | undefined> {
      const ref = references[path.slice(1)]
      if (ref == null) return undefined
      if (Array.isArray(ref)) {
        const [target, offset, length] = ref
        const resolved = typeof target === 'string'
          ? target.replace(/\{\{([^}]+)\}\}/g, (_, key) => templates?.[key] ?? '')
          : ''
        const url = URL.canParse(resolved) ? new URL(resolved) : null
        const apiAsset = url?.protocol === 'https:' &&
          (url.hostname === 'api.dandiarchive.org' || url.hostname === 'api.sandbox.dandiarchive.org') &&
          url.pathname.endsWith(`/assets/${assetId}/download/`)
        if ((!apiAsset && resolved !== source) || !Number.isSafeInteger(offset) ||
          !Number.isSafeInteger(length) || offset < 0 || length <= 0 || offset + length > fileSize) {
          throw new Error('Unsupported LINDI byte reference.')
        }
        return readBytes(offset, length)
      }
      if (typeof ref === 'string') {
        if (!ref.startsWith('base64:')) return encoder.encode(ref)
        return Uint8Array.from(atob(ref.slice(7)), (character) => character.charCodeAt(0))
      }
      return encoder.encode(JSON.stringify(ref))
    },
  }

  async function load(path: string): Promise<void> {
    if (datasets.has(path)) return
    const array = await zarr.open(zarr.root(store).resolve(path), { kind: 'array' })
    const samples = await zarr.get(array)
    if (!samples || typeof samples !== 'object' || !('data' in samples) ||
      !ArrayBuffer.isView(samples.data) || array.shape.length !== 1) {
      throw new Error('Unsupported LINDI waveform array.')
    }
    datasets.set(path, { shape: array.shape, attrs: array.attrs, value: samples.data as unknown as ArrayLike<number> })
  }

  return {
    recording,
    async readSweep(index: number) {
      const sweep = recording.sweeps[index]
      if (!sweep) throw new Error(`Unknown sweep index ${index}`)
      try {
        await Promise.all([
          load(`acquisition/${sweep.responseName}/data`),
          sweep.stimulusName ? load(`${stimulusRoot}/${sweep.stimulusName}/data`) : undefined,
        ])
        return readSweepSamples(file, recording, index)
      } finally {
        datasets.clear()
      }
    },
  }
}
