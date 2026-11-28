import type { CatalogColumnSpec, CatalogRow } from '../models/sanPyPackage'

const API = 'https://api.dandiarchive.org'
const RELEASE = /^\d+\.\d+\.\d+$/

type Named = { name?: string }
type AssetMetadata = {
  contentUrl?: string[]
  encodingFormat?: string
  measurementTechnique?: Named[]
  variableMeasured?: { value?: string }[]
  wasAttributedTo?: {
    schemaKey?: string; identifier?: string; species?: Named; sex?: Named; age?: { value?: string }
  }[]
  wasGeneratedBy?: {
    schemaKey?: string; identifier?: string; name?: string; startDate?: string; description?: string
  }[]
}

export interface DandisetAsset {
  row: CatalogRow
  fileMetadata: Record<string, unknown>
  experimentalMetadata: Record<string, unknown>
}

export interface LoadedDandiset {
  id: string
  version: string
  assets: Map<string, DandisetAsset>
  catalogRows: CatalogRow[]
}

export const dandisetColumns: CatalogColumnSpec[] = [
  { name: 'file', title: 'File path', role: 'display' },
  { name: 'size', title: 'Size (MB)', role: 'display', format: 'megabytes' },
  { name: 'subject', title: 'Subject', role: 'display' },
  { name: 'species', title: 'Species', role: 'display' },
  { name: 'sex', title: 'Sex', role: 'display' },
  { name: 'age', title: 'Age', role: 'display' },
  { name: 'recording_mode', title: 'Recording mode', role: 'display' },
  { name: 'sweeps', title: 'Sweeps', role: 'display' },
  { name: 'sample_rate', title: 'Sample rate (Hz)', role: 'display' },
]

export function parseDandisetInput(input: string): { id: string; version?: string } {
  const value = input.trim()
  const identifier = /^(?:DANDI:)?(\d{6})$/i.exec(value)
  if (identifier?.[1]) return { id: identifier[1] }
  const versionedIdentifier = /^DANDI:(\d{6})\/(\d+\.\d+\.\d+)$/i.exec(value)
  if (versionedIdentifier) return { id: versionedIdentifier[1]!, version: versionedIdentifier[2]! }
  const url = URL.canParse(value) ? new URL(value) : null
  const match = url?.origin === 'https://dandiarchive.org' &&
    /^\/dandiset\/(\d{6})(?:\/([^/]+))?(?:\/files)?\/?$/.exec(url.pathname)
  if (!match) throw new Error('Enter a six-digit DANDI ID, a DANDI: identifier, or a DANDI Archive URL.')
  const [, id, version] = match
  if (version && version !== 'draft' && version !== 'files' && !RELEASE.test(version)) {
    throw new Error('Enter a published Dandiset version or an explicit draft URL.')
  }
  return { id: id!, version: version === 'files' ? undefined : version }
}

async function getJson<T>(url: URL, signal?: AbortSignal): Promise<T> {
  const response = await fetch(url, { signal })
  if (!response.ok) throw new Error(`DANDI request failed (HTTP ${response.status}).`)
  return await response.json() as T
}

export async function loadDandiset(input: string, signal?: AbortSignal): Promise<LoadedDandiset> {
  const { id, version: requestedVersion } = parseDandisetInput(input)
  const root = new URL(`/api/dandisets/${id}/`, API)
  const summary = await getJson<{
    embargo_status?: string
    most_recent_published_version?: { version?: string } | null
    draft_version?: { version?: string } | null
  }>(root, signal)
  if (summary.embargo_status !== 'OPEN') throw new Error('This Dandiset is not publicly accessible.')
  const version = requestedVersion ?? summary.most_recent_published_version?.version ?? summary.draft_version?.version
  if (!version) throw new Error('No published release or public draft is available.')

  const assets = new Map<string, DandisetAsset>()
  const endpoint = new URL(`versions/${version}/assets/`, root)
  let page: URL | null = new URL('?metadata=true&page_size=100', endpoint)
  while (page) {
    const result: {
      next: string | null
      results: { asset_id: string; path: string; size: number; blob: string | null; metadata?: AssetMetadata }[]
    } = await getJson(page, signal)
    for (const { asset_id, path, size, blob, metadata } of result.results) {
      if (!blob || !path.toLowerCase().endsWith('.nwb')) continue
      const downloadUrl = new URL(`/api/assets/${encodeURIComponent(asset_id)}/download/`, API).href
      const neurosiftUrl = new URL('https://neurosift.app/nwb')
      neurosiftUrl.search = new URLSearchParams({ url: downloadUrl, dandisetId: id, dandisetVersion: version }).toString()
      const url = metadata?.contentUrl?.find((value) =>
        URL.canParse(value) && new URL(value).origin === 'https://dandiarchive.s3.amazonaws.com',
      ) ?? downloadUrl
      const participant = metadata?.wasAttributedTo?.find((item) => item.schemaKey === 'Participant')
      const session = metadata?.wasGeneratedBy?.find((item) => item.schemaKey === 'Session')
      const types = new Set(metadata?.variableMeasured?.map(({ value }) => value))
      const currentClamp = types.has('CurrentClampSeries') || types.has('IZeroClampSeries')
      const voltageClamp = types.has('VoltageClampSeries')
      const recordingMode = currentClamp && voltageClamp ? 'Mixed clamp'
        : currentClamp ? 'Current clamp' : voltageClamp ? 'Voltage clamp' : null
      assets.set(asset_id, {
        row: {
          stem: asset_id, file: path, size, asset_id, dandiset_id: id, raw_nwb_url: url,
          neurosift_url: neurosiftUrl.href,
          subject: participant?.identifier ?? null,
          species: participant?.species?.name ?? null,
          sex: participant?.sex?.name ?? null,
          age: participant?.age?.value ?? null,
          recording_mode: recordingMode, sweeps: null, sample_rate: null,
        },
        fileMetadata: {
          Path: path, 'Asset ID': asset_id, Dandiset: id, Version: version, 'Size (bytes)': size,
          Format: metadata?.encodingFormat,
          Technique: metadata?.measurementTechnique?.map((item) => item.name).filter(Boolean).join(', '),
        },
        experimentalMetadata: {
          Subject: participant?.identifier, Species: participant?.species?.name,
          Sex: participant?.sex?.name, Age: participant?.age?.value,
          Session: session?.name ?? session?.identifier, 'Session start': session?.startDate,
          Description: session?.description,
        },
      })
    }
    page = result.next ? new URL(result.next, endpoint) : null
    if (page && (page.origin !== endpoint.origin || page.pathname !== endpoint.pathname)) {
      throw new Error('Unexpected DANDI asset pagination URL.')
    }
    if (page) page.searchParams.set('metadata', 'true')
  }
  return { id, version, assets, catalogRows: [...assets.values()].map(({ row }) => row) }
}
