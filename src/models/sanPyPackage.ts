/** Types for the SanPy package layout written by ``scripts/ipfx`` (format sanpy-package). */

import type { ColumnSchema, DatasetInput, NicePoolPreset, NicePoolState } from '@mapmanager/nicepool'
import type { MetadataDefinitions, ResourceFetch, TraceOverlayDefinition } from './traceCollection'

export const SANPY_PACKAGE_FORMAT = 'sanpy-package'
export const SANPY_PACKAGE_VERSION = '3'

export type CatalogXTableRole = 'display' | 'link' | 'hidden'

export interface SanPyPackageProducer {
  name: string
  entry: string
}

/** Paths under ``nicepool_tables/`` for one NicePool-backed table. */
export interface SanPyPackageTablePaths {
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
  all_spikes: SanPyPackageTablePaths
  file_summary: SanPyPackageTablePaths
  per_file_param_files: Record<string, string>
  raw_nwb: Record<string, string>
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
}

export type CatalogRow = Record<string, string | number | boolean | null>

/** NicePool glue + rows for one packaged table. */
export interface LoadedSanPyPackageTable {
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
  allSpikes: LoadedSanPyPackageTable
  fileSummary: LoadedSanPyPackageTable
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
  fileSummary: Record<string, unknown>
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
