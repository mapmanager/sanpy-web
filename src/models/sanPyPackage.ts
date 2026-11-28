/** Types for the SanPy package layout written by ``acqstore_dandi_export`` (format sanpy-package). */

import type { ColumnSchema, DatasetInput, NicePoolPreset, NicePoolState } from '@mapmanager/nicepool'
import type { MetadataDefinitions, ResourceFetch, TraceOverlayDefinition } from './traceCollection'

export const SANPY_PACKAGE_FORMAT = 'sanpy-package'
export const SANPY_PACKAGE_VERSION = '3'

export type CatalogXTableRole = 'display' | 'link' | 'hidden'

export interface SanPyPackageProducer {
  name: string
  entry: string
}

/** How NicePool rows bridge to the main GUI file / sweep / spike focus. */
export type NicePoolTableSelection = 'file' | 'sweep' | 'spike'

/**
 * One discoverable NicePool table from ``collection.nicepool_tables``.
 *
 * Paths are relative to the ``sanpy/`` package root.
 */
export interface SanPyPackageNicePoolTableDecl {
  id: string
  label: string
  selection: NicePoolTableSelection
  columns: string
  dataset: string
  nicepool_state: string
  nicepool_presets?: string
  pooled_csv?: string
}

/**
 * NicePool ``DatasetInput`` fields other than ``rows`` and ``schema``.
 *
 * Loaded from ``*.dataset.json`` (camelCase, NicePool-native).
 */
export type SanPyPackageDatasetConfig = Pick<
  DatasetInput,
  'rowIdColumn' | 'preFilterColumns' | 'aggregation'
>

export interface SanPyPackageCollection {
  format: typeof SANPY_PACKAGE_FORMAT
  version: typeof SANPY_PACKAGE_VERSION
  producer: SanPyPackageProducer
  package_root: string
  path_base: string
  catalog_csv: string
  catalog_schema: string
  run_dir: string
  files_dir: string
  nicepool_tables_dir: string
  schemas_dir: string
  schemas: Record<string, string>
  /** Required array; may be empty (no NicePool results tables). */
  nicepool_tables: SanPyPackageNicePoolTableDecl[]
  per_file_param_files: Record<string, string>
  raw_nwb: Record<string, string>
  dandiset?: { url?: string }
  /** Package-level signal-viewer scatter defs (shared by every NWB). */
  trace_overlays: string
  n_files_listed: number
  n_files_mirrored: number
  n_files_analyzed: number
  n_files_analysis_failed: number
}

export interface CatalogColumnSpec {
  name: string
  title: string
  role: CatalogXTableRole
  format?: 'megabytes'
}

export type CatalogRow = Record<string, string | number | boolean | null>

/** NicePool glue + rows for one packaged table, with declaration metadata. */
export interface LoadedSanPyPackageTable {
  id: string
  label: string
  selection: NicePoolTableSelection
  columns: ColumnSchema[]
  dataset: SanPyPackageDatasetConfig
  nicePoolState: NicePoolState
  presets: NicePoolPreset[]
  rows: Record<string, unknown>[]
}

export interface LoadedSanPyPackage {
  root: URL
  fetch: ResourceFetch
  collection: SanPyPackageCollection
  catalogRows: CatalogRow[]
  catalogColumns: CatalogColumnSpec[]
  /** Ordered NicePool tables from ``collection.nicepool_tables`` (may be empty). */
  nicePoolTables: LoadedSanPyPackageTable[]
  /** Shared overlay defs from ``collection.trace_overlays``. */
  traceOverlays: TraceOverlayDefinition[]
  schemas: {
    experimental_metadata: Record<string, unknown>
    file_metadata: Record<string, unknown>
    ipfx_spike_params: Record<string, unknown>
  }
}

export interface LoadedSanPyPackageFile {
  stem: string
  fileName: string
  hasAnalysis: boolean
  experimentalMetadata: Record<string, unknown>
  fileMetadata: Record<string, unknown>
  spikeParams: Record<string, unknown>
  experimentalMetadataDefinitions: MetadataDefinitions
  fileMetadataDefinitions: MetadataDefinitions
  spikeParamsDefinitions: MetadataDefinitions
  spikes: Record<string, unknown>[]
  /** Catalog path to a package-relative NWB (may include ``..``). */
  rawNwbRelpath: string | null
  /** Absolute remote (or hosted) NWB URL when present (Mode 1). */
  rawNwbUrl: string | null
  /** DANDI asset UUID when present (cache key / Neurosift). */
  assetId: string | null
  /** Optional Neurosift deep-link from the catalog. */
  neurosiftUrl: string | null
}
