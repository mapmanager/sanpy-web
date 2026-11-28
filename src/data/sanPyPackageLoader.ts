/** Load SanPy package collections written by ``acqstore_dandi_export`` (layout v3). */

import Papa from 'papaparse'
import type { ColumnSchema, DatasetInput, NicePoolPreset, NicePoolRow, NicePoolState } from '@mapmanager/nicepool'
import type {
  CatalogColumnSpec,
  CatalogRow,
  CatalogXTableRole,
  LoadedSanPyPackage,
  LoadedSanPyPackageFile,
  LoadedSanPyPackageTable,
  NicePoolTableSelection,
  SanPyPackageCollection,
  SanPyPackageDatasetConfig,
  SanPyPackageNicePoolTableDecl,
} from '../models/sanPyPackage'
import {
  SANPY_PACKAGE_FORMAT,
  SANPY_PACKAGE_VERSION,
} from '../models/sanPyPackage'
import type { ResourceFetch, TraceOverlayDefinition, TraceOverlayDocument } from '../models/traceCollection'
import { metadataDefinitionsFromJsonSchema } from './jsonSchemaCardLabels'
import { loadJson, relativePath } from './sanPyZarrLoader'

function object(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function quoted(value: unknown): string {
  return JSON.stringify(value) ?? 'undefined'
}

function rootUrl(value: string | URL): URL {
  const base = typeof window === 'undefined' ? 'http://localhost/' : window.location.href
  return new URL(String(value).replace(/\/?$/, '/'), base)
}

/**
 * Encode each path segment so characters like ``#`` are not treated as a URL fragment.
 *
 * ``.`` / ``..`` segments are left unchanged for mirrored NWB paths.
 */
export function encodeRelativeResourcePath(relativePath: string): string {
  return relativePath
    .split('/')
    .map((segment) => (segment === '' || segment === '.' || segment === '..' ? segment : encodeURIComponent(segment)))
    .join('/')
}

/** Resolve a package-relative path against the ``sanpy/`` root with safe encoding. */
export function packageResourceUrl(root: URL, relativePath: string): URL {
  return new URL(encodeRelativeResourcePath(relativePath), root)
}

async function tryLoadJson(
  url: URL,
  resourceFetch: ResourceFetch,
  signal?: AbortSignal,
): Promise<unknown | null> {
  const response = await resourceFetch(url, signal ? { signal } : undefined)
  if (response.status === 404) return null
  if (!response.ok) throw new Error(`Could not load ${url.href}: HTTP ${response.status}`)
  return await response.json()
}

function parseXTableRole(value: unknown): CatalogXTableRole {
  if (value === 'display' || value === 'link' || value === 'hidden') return value
  return 'hidden'
}

export function catalogColumnsFromSchema(schema: unknown): CatalogColumnSpec[] {
  if (!object(schema) || !object(schema.properties)) {
    throw new Error('Invalid catalog schema: expected an object with properties')
  }
  return Object.entries(schema.properties).map(([name, property]) => {
    const prop = object(property) ? property : {}
    return {
      name,
      title: typeof prop.title === 'string' && prop.title ? prop.title : name,
      role: parseXTableRole(prop.x_table),
    }
  })
}

function cellValue(value: unknown): string | number | boolean | null {
  if (value === null || value === undefined || value === '') return null
  if (typeof value === 'boolean' || typeof value === 'number' || typeof value === 'string') return value
  return String(value)
}

export function parseCatalogCsv(text: string): CatalogRow[] {
  const parsed = Papa.parse<Record<string, unknown>>(text, {
    header: true,
    dynamicTyping: true,
    skipEmptyLines: true,
  })
  if (parsed.errors.length) {
    throw new Error(`Could not parse catalog.csv: ${parsed.errors[0]!.message}`)
  }
  return parsed.data.map((row) => {
    const out: CatalogRow = {}
    for (const [key, value] of Object.entries(row)) out[key] = cellValue(value)
    return out
  })
}

export function catalogHasAnalysis(row: CatalogRow): boolean {
  const value = row.has_analysis
  return value === true || value === 'True' || value === 'true' || value === 1
}

function requireRelativePath(value: unknown, label: string): string {
  if (typeof value !== 'string' || !relativePath(value)) {
    throw new Error(`Invalid ${label}: ${quoted(value)} (expected a relative path)`)
  }
  return value
}

function parseCollection(raw: unknown): SanPyPackageCollection {
  if (!object(raw)) throw new Error('Invalid SanPy package collection.json: expected an object')
  if (raw.format !== SANPY_PACKAGE_FORMAT) {
    throw new Error(
      `Unsupported SanPy package format in collection.json: found ${quoted(raw.format)}, expected ${quoted(SANPY_PACKAGE_FORMAT)}`,
    )
  }
  if (raw.version !== SANPY_PACKAGE_VERSION) {
    throw new Error(
      `Unsupported SanPy package version in collection.json: found ${quoted(raw.version)}, expected ${quoted(SANPY_PACKAGE_VERSION)}`,
    )
  }
  if (!object(raw.producer) || typeof raw.producer.name !== 'string' || typeof raw.producer.entry !== 'string') {
    throw new Error('Invalid SanPy package producer in collection.json')
  }
  if (!object(raw.schemas)) throw new Error('Invalid SanPy package schemas map in collection.json')
  if (!object(raw.per_file_param_files)) {
    throw new Error('Invalid SanPy package per_file_param_files in collection.json')
  }
  raw.nicepool_tables = parseNicePoolTableDecls(raw.nicepool_tables)
  for (const key of [
    'catalog_csv',
    'catalog_schema',
    'run_dir',
    'files_dir',
    'nicepool_tables_dir',
    'schemas_dir',
    'package_root',
    'path_base',
    'trace_overlays',
  ] as const) {
    requireRelativePath(raw[key], key)
  }
  return raw as unknown as SanPyPackageCollection
}

function parseTraceOverlays(raw: unknown, label: string): TraceOverlayDefinition[] {
  if (!object(raw) || !Array.isArray(raw.overlays)) {
    throw new Error(`Invalid ${label}: expected { overlays: [...] }`)
  }
  return (raw as unknown as TraceOverlayDocument).overlays.map((entry, index) => {
    if (
      !object(entry)
      || typeof entry.id !== 'string'
      || typeof entry.label !== 'string'
      || typeof entry.x_result !== 'string'
      || typeof entry.y_result !== 'string'
      || typeof entry.point_id_result !== 'string'
      || typeof entry.sweep_result !== 'string'
    ) {
      throw new Error(`Invalid ${label} overlays[${index}]`)
    }
    return entry as TraceOverlayDefinition
  })
}

function parseNicePoolTableDecls(raw: unknown): SanPyPackageNicePoolTableDecl[] {
  if (!Array.isArray(raw)) {
    throw new Error('Invalid SanPy package nicepool_tables in collection.json: expected an array')
  }
  return raw.map((entry, index) => {
    if (!object(entry)) {
      throw new Error(`Invalid SanPy package nicepool_tables[${index}] in collection.json`)
    }
    if (typeof entry.id !== 'string' || !entry.id) {
      throw new Error(`Invalid SanPy package nicepool_tables[${index}].id`)
    }
    if (typeof entry.label !== 'string' || !entry.label) {
      throw new Error(`Invalid SanPy package nicepool_tables[${index}].label`)
    }
    if (entry.selection !== 'file' && entry.selection !== 'sweep' && entry.selection !== 'spike') {
      throw new Error(
        `Invalid SanPy package nicepool_tables[${index}].selection: ${quoted(entry.selection)}`,
      )
    }
    for (const key of ['columns', 'dataset', 'nicepool_state'] as const) {
      if (typeof entry[key] !== 'string' || !relativePath(entry[key])) {
        throw new Error(`Invalid SanPy package nicepool_tables[${index}].${key}`)
      }
    }
    if (entry.nicepool_presets !== undefined) {
      if (typeof entry.nicepool_presets !== 'string' || !relativePath(entry.nicepool_presets)) {
        throw new Error(`Invalid SanPy package nicepool_tables[${index}].nicepool_presets`)
      }
    }
    if (entry.pooled_csv !== undefined) {
      if (typeof entry.pooled_csv !== 'string' || !relativePath(entry.pooled_csv)) {
        throw new Error(`Invalid SanPy package nicepool_tables[${index}].pooled_csv`)
      }
    }
    return entry as unknown as SanPyPackageNicePoolTableDecl
  })
}

function parseColumnSchema(raw: unknown, label: string): ColumnSchema[] {
  if (!Array.isArray(raw)) throw new Error(`Invalid ${label}: expected an array`)
  return raw.map((entry) => {
    if (!object(entry) || typeof entry.name !== 'string' || typeof entry.type !== 'string') {
      throw new Error(`Invalid ColumnSchema entry in ${label}`)
    }
    return entry as unknown as ColumnSchema
  })
}

function parseNicePoolState(raw: unknown, label: string): NicePoolState {
  if (!object(raw) || raw.schemaVersion !== 1 || !Array.isArray(raw.plots)) {
    throw new Error(`Invalid ${label}`)
  }
  return raw as unknown as NicePoolState
}

function parseDatasetConfig(raw: unknown, label: string): SanPyPackageDatasetConfig {
  if (!object(raw) || typeof raw.rowIdColumn !== 'string' || !raw.rowIdColumn) {
    throw new Error(`Invalid ${label}: expected rowIdColumn`)
  }
  if (raw.schema !== undefined) {
    throw new Error(`Invalid ${label}: schema belongs in *.columns.json`)
  }
  if (raw.rows !== undefined) {
    throw new Error(`Invalid ${label}: rows come from the CSV, not dataset.json`)
  }
  let preFilterColumns: string[] | undefined
  if (raw.preFilterColumns !== undefined) {
    if (!Array.isArray(raw.preFilterColumns) || !raw.preFilterColumns.every((item) => typeof item === 'string')) {
      throw new Error(`Invalid ${label}: preFilterColumns must be a string array`)
    }
    preFilterColumns = raw.preFilterColumns as string[]
  }
  let aggregation: SanPyPackageDatasetConfig['aggregation']
  if (raw.aggregation !== undefined) {
    if (!object(raw.aggregation) || typeof raw.aggregation.groupByColumn !== 'string' || !raw.aggregation.groupByColumn) {
      throw new Error(`Invalid ${label}: aggregation.groupByColumn must be a nonempty string`)
    }
    if (
      !Array.isArray(raw.aggregation.preserveColumns)
      || !raw.aggregation.preserveColumns.every((item) => typeof item === 'string')
    ) {
      throw new Error(`Invalid ${label}: aggregation.preserveColumns must be a string array`)
    }
    aggregation = {
      groupByColumn: raw.aggregation.groupByColumn,
      preserveColumns: raw.aggregation.preserveColumns as string[],
    }
  }
  return {
    rowIdColumn: raw.rowIdColumn,
    ...(preFilterColumns ? { preFilterColumns } : {}),
    ...(aggregation ? { aggregation } : {}),
  }
}

function parseNicePoolPresets(raw: unknown, label: string): NicePoolPreset[] {
  if (!Array.isArray(raw)) throw new Error(`Invalid ${label}: expected an array`)
  return raw.map((entry, index) => {
    if (!object(entry) || entry.schemaVersion !== 1 || typeof entry.name !== 'string') {
      throw new Error(`Invalid ${label} entry ${index}`)
    }
    parseNicePoolState(entry.state, `${label}[${index}].state`)
    return entry as unknown as NicePoolPreset
  })
}

async function loadPackageTable(
  decl: SanPyPackageNicePoolTableDecl,
  options: {
    root: URL
    resourceFetch: ResourceFetch
    signal: AbortSignal | undefined
  },
): Promise<LoadedSanPyPackageTable> {
  const { root, resourceFetch, signal } = options
  const [columns, dataset, nicePoolState, presetsRaw, rows] = await Promise.all([
    loadJson<unknown>(packageResourceUrl(root, decl.columns), resourceFetch, signal).then((raw) =>
      parseColumnSchema(raw, decl.columns),
    ),
    loadJson<unknown>(packageResourceUrl(root, decl.dataset), resourceFetch, signal).then((raw) =>
      parseDatasetConfig(raw, decl.dataset),
    ),
    loadJson<unknown>(packageResourceUrl(root, decl.nicepool_state), resourceFetch, signal).then((raw) =>
      parseNicePoolState(raw, decl.nicepool_state),
    ),
    decl.nicepool_presets
      ? loadJson<unknown>(packageResourceUrl(root, decl.nicepool_presets), resourceFetch, signal)
      : Promise.resolve([]),
    decl.pooled_csv
      ? loadCsvRows(packageResourceUrl(root, decl.pooled_csv), resourceFetch, signal)
      : Promise.resolve([]),
  ])
  const presets = decl.nicepool_presets
    ? parseNicePoolPresets(presetsRaw, decl.nicepool_presets)
    : []
  return {
    id: decl.id,
    label: decl.label,
    selection: decl.selection as NicePoolTableSelection,
    columns,
    dataset,
    nicePoolState,
    presets,
    rows,
  }
}

async function loadText(
  url: URL,
  resourceFetch: ResourceFetch,
  signal?: AbortSignal,
): Promise<string> {
  const response = await resourceFetch(url, signal ? { signal } : undefined)
  if (!response.ok) throw new Error(`Could not load ${url.href}: HTTP ${response.status}`)
  return await response.text()
}

async function loadCsvRows(
  url: URL,
  resourceFetch: ResourceFetch,
  signal?: AbortSignal,
): Promise<Record<string, unknown>[]> {
  const text = await loadText(url, resourceFetch, signal)
  const parsed = Papa.parse<Record<string, unknown>>(text, {
    header: true,
    dynamicTyping: true,
    skipEmptyLines: true,
  })
  if (parsed.errors.length) throw new Error(`Could not parse ${url.href}: ${parsed.errors[0]!.message}`)
  return parsed.data
}

/**
 * Resolve a package root that may be either the ``sanpy/`` folder or its parent.
 *
 * Tries ``collection.json`` at the given root, then ``sanpy/collection.json``.
 */
export async function resolveSanPyPackageRoot(
  root: string | URL,
  resourceFetch: ResourceFetch = (input, init) => globalThis.fetch(input, init),
  signal?: AbortSignal,
): Promise<{ root: URL; raw: unknown }> {
  const resolved = rootUrl(root)
  const atRoot = await tryLoadJson(new URL('collection.json', resolved), resourceFetch, signal)
  if (atRoot !== null) return { root: resolved, raw: atRoot }
  const nestedRoot = new URL('sanpy/', resolved)
  const nested = await tryLoadJson(new URL('collection.json', nestedRoot), resourceFetch, signal)
  if (nested !== null) return { root: nestedRoot, raw: nested }
  throw new Error(`Could not find collection.json under ${resolved.href}`)
}

export async function loadSanPyPackage(
  root: string | URL,
  resourceFetch: ResourceFetch = (input, init) => globalThis.fetch(input, init),
  signal?: AbortSignal,
): Promise<LoadedSanPyPackage> {
  const { root: resolved, raw } = await resolveSanPyPackageRoot(root, resourceFetch, signal)
  const collection = parseCollection(raw)
  const catalogSchema = await loadJson<unknown>(
    packageResourceUrl(resolved, collection.catalog_schema),
    resourceFetch,
    signal,
  )
  const catalogColumns = catalogColumnsFromSchema(catalogSchema)
  const catalogText = await loadText(packageResourceUrl(resolved, collection.catalog_csv), resourceFetch, signal)
  const catalogRows = parseCatalogCsv(catalogText)

  const schemaKeys = {
    experimental_metadata: collection.schemas.experimental_metadata,
    file_metadata: collection.schemas.file_metadata,
    ipfx_spike_params: collection.schemas.ipfx_spike_params,
  } as const
  for (const [key, path] of Object.entries(schemaKeys)) {
    if (typeof path !== 'string' || !relativePath(path)) {
      throw new Error(`Invalid schemas.${key} path in collection.json: ${quoted(path)}`)
    }
  }

  const [experimentalSchema, fileSchema, spikeParamsSchema, nicePoolTables, traceOverlaysRaw] =
    await Promise.all([
      loadJson<Record<string, unknown>>(
        packageResourceUrl(resolved, schemaKeys.experimental_metadata),
        resourceFetch,
        signal,
      ),
      loadJson<Record<string, unknown>>(
        packageResourceUrl(resolved, schemaKeys.file_metadata),
        resourceFetch,
        signal,
      ),
      loadJson<Record<string, unknown>>(
        packageResourceUrl(resolved, schemaKeys.ipfx_spike_params),
        resourceFetch,
        signal,
      ),
      Promise.all(
        collection.nicepool_tables.map((decl) =>
          loadPackageTable(decl, { root: resolved, resourceFetch, signal }),
        ),
      ),
      loadJson<unknown>(packageResourceUrl(resolved, collection.trace_overlays), resourceFetch, signal),
    ])

  return {
    root: resolved,
    fetch: resourceFetch,
    collection,
    catalogRows,
    catalogColumns,
    nicePoolTables,
    traceOverlays: parseTraceOverlays(traceOverlaysRaw, collection.trace_overlays),
    schemas: {
      experimental_metadata: experimentalSchema,
      file_metadata: fileSchema,
      ipfx_spike_params: spikeParamsSchema,
    },
  }
}

export async function loadSanPyPackageFile(
  source: LoadedSanPyPackage,
  row: CatalogRow,
  signal?: AbortSignal,
): Promise<LoadedSanPyPackageFile> {
  const stem = typeof row.stem === 'string' ? row.stem : ''
  const fileName = typeof row.file === 'string' ? row.file : stem
  const rawNwbRelpath = typeof row.raw_nwb_relpath === 'string' && row.raw_nwb_relpath
    ? row.raw_nwb_relpath
    : null
  const rawNwbUrl = typeof row.raw_nwb_url === 'string' && row.raw_nwb_url
    ? row.raw_nwb_url
    : null
  const assetId = typeof row.asset_id === 'string' && row.asset_id ? row.asset_id : null
  const neurosiftUrl =
    typeof row.neurosift_url === 'string' && row.neurosift_url ? row.neurosift_url : null

  if (!catalogHasAnalysis(row)) {
    return {
      stem,
      fileName,
      hasAnalysis: false,
      fileSummary: {},
      experimentalMetadata: {},
      fileMetadata: {},
      spikeParams: {},
      experimentalMetadataDefinitions: {},
      fileMetadataDefinitions: {},
      spikeParamsDefinitions: {},
      spikes: [],
      rawNwbRelpath,
      rawNwbUrl,
      assetId,
      neurosiftUrl,
    }
  }

  const summaryPath = requireRelativePath(row.file_summary_json, 'file_summary_json')
  const spikesPath = requireRelativePath(row.all_spikes_csv, 'all_spikes_csv')
  const relativeDir = requireRelativePath(row.relative_dir, 'relative_dir')
  const paramFiles = source.collection.per_file_param_files

  const experimentalPath = requireRelativePath(
    `${relativeDir}/${paramFiles.experimental_metadata}`,
    'experimental_metadata',
  )
  const fileMetaPath = requireRelativePath(
    `${relativeDir}/${paramFiles.file_metadata}`,
    'file_metadata',
  )
  const spikeParamsPath = requireRelativePath(
    `${relativeDir}/${paramFiles.ipfx_spike_params}`,
    'ipfx_spike_params',
  )

  const [fileSummary, experimentalMetadata, fileMetadata, spikeParams, spikes] = await Promise.all([
    loadJson<Record<string, unknown>>(packageResourceUrl(source.root, summaryPath), source.fetch, signal),
    loadJson<Record<string, unknown>>(packageResourceUrl(source.root, experimentalPath), source.fetch, signal),
    loadJson<Record<string, unknown>>(packageResourceUrl(source.root, fileMetaPath), source.fetch, signal),
    loadJson<Record<string, unknown>>(packageResourceUrl(source.root, spikeParamsPath), source.fetch, signal),
    loadCsvRows(packageResourceUrl(source.root, spikesPath), source.fetch, signal),
  ])

  return {
    stem,
    fileName,
    hasAnalysis: true,
    fileSummary,
    experimentalMetadata,
    fileMetadata,
    spikeParams,
    experimentalMetadataDefinitions: metadataDefinitionsFromJsonSchema(source.schemas.experimental_metadata),
    fileMetadataDefinitions: metadataDefinitionsFromJsonSchema(source.schemas.file_metadata),
    spikeParamsDefinitions: metadataDefinitionsFromJsonSchema(source.schemas.ipfx_spike_params),
    spikes,
    rawNwbRelpath,
    rawNwbUrl,
    assetId,
    neurosiftUrl,
  }
}

/** Build NicePool ``DatasetInput`` from CSV rows + columns + dataset JSON. */
export function packageNicePoolDataset(
  rows: NicePoolRow[],
  columns: ColumnSchema[],
  dataset: SanPyPackageDatasetConfig,
): DatasetInput {
  return {
    rows,
    schema: columns,
    rowIdColumn: dataset.rowIdColumn,
    ...(dataset.preFilterColumns ? { preFilterColumns: dataset.preFilterColumns } : {}),
    ...(dataset.aggregation ? { aggregation: dataset.aggregation } : {}),
  }
}

/** Flatten file-summary scalars for JsonValuesPanel (omit nested tables). */
export function fileSummaryCardValues(summary: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(summary)) {
    if (key === 'sweep_features' || key === 'scientific_notes') continue
    if (value !== null && typeof value === 'object') continue
    out[key] = value
  }
  return out
}
