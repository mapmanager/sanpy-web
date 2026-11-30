/** Resolve NicePool primary selection → package catalog stem (+ optional sweep/spike). */

import type { NicePoolSelection } from '@mapmanager/nicepool'
import type { NicePoolTableSelection } from '../models/sanPyPackage'

/** Intent applied to the package main GUI from one NicePool selection. */
export interface PackageSelectionIntent {
  stem: string
  /** 0-based sweep index when a source spike/sweep row was selected; otherwise null. */
  sweepIndex: number | null
  /** Spike id for signal-viewer scatter highlight; otherwise null. */
  spikeNumber: string | null
}

/** Main GUI → NicePool selection grain. */
export type MainGuiSelectionMode = 'file' | 'sweep' | 'spike'

function asNonemptyString(value: unknown): string | null {
  if (typeof value === 'string' && value) return value
  if (typeof value === 'number' && Number.isFinite(value)) return String(value)
  return null
}

function asSweepIndex(value: unknown): number | null {
  if (typeof value === 'number' && Number.isInteger(value) && value >= 0) return value
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value)
    if (Number.isInteger(parsed) && parsed >= 0) return parsed
  }
  return null
}

function parseAggregateStem(primaryRowId: string): string | null {
  const prefix = 'aggregate:stem:'
  if (!primaryRowId.startsWith(prefix)) return null
  try {
    const value = JSON.parse(primaryRowId.slice(prefix.length)) as unknown
    return typeof value === 'string' && value ? value : null
  } catch {
    return null
  }
}

function findRowById(
  rows: ReadonlyArray<Record<string, unknown>>,
  rowIdColumn: string,
  primaryRowId: string,
): Record<string, unknown> | null {
  return rows.find((row) => String(row[rowIdColumn]) === primaryRowId) ?? null
}

function sweepRowId(stem: string, sweepIndex: number): string {
  return `${stem}:${sweepIndex}`
}

/**
 * Map a NicePool ``primaryRowId`` to a package selection intent.
 *
 * Strategies follow ``collection.nicepool_tables[].selection`` (not table id):
 *
 * - ``file`` → stem only (``rowIdColumn`` is usually ``stem``).
 * - ``sweep`` → stem + ``sweep_id``.
 * - ``spike`` → aggregate stem, or stem + sweep + spike from a source row.
 *
 * Args:
 *   selection: Table selection grain from the package declaration.
 *   primaryRowId: NicePool selection id.
 *   rows: Active table rows (pooled CSV).
 *   rowIdColumn: From ``*.dataset.json``.
 *
 * Returns:
 *   Intent, or ``null`` when the id cannot be resolved to a stem.
 */
export function resolvePackageNicePoolSelection(options: {
  selection: NicePoolTableSelection
  primaryRowId: string
  rows: ReadonlyArray<Record<string, unknown>>
  rowIdColumn: string
}): PackageSelectionIntent | null {
  const { selection, primaryRowId, rows, rowIdColumn } = options
  if (!primaryRowId) return null

  if (selection === 'file') {
    const row = findRowById(rows, rowIdColumn, primaryRowId)
    const stem = asNonemptyString(row?.stem) ?? (row ? null : primaryRowId)
    return stem ? { stem, sweepIndex: null, spikeNumber: null } : null
  }

  if (selection === 'sweep') {
    const row = findRowById(rows, rowIdColumn, primaryRowId)
    if (!row) return null
    const stem = asNonemptyString(row.stem)
    if (!stem) return null
    return {
      stem,
      sweepIndex: asSweepIndex(row.sweep_id),
      spikeNumber: null,
    }
  }

  const aggregateStem = parseAggregateStem(primaryRowId)
  if (aggregateStem) {
    return { stem: aggregateStem, sweepIndex: null, spikeNumber: null }
  }

  const row = findRowById(rows, rowIdColumn, primaryRowId)
  if (row) {
    const stem = asNonemptyString(row.stem)
    if (!stem) return null
    const spikeNumber = asNonemptyString(row.spikeNumber)
    const sweepIndex = asSweepIndex(row.sweep_id)
    if (spikeNumber !== null && sweepIndex !== null) {
      return { stem, sweepIndex, spikeNumber }
    }
    return { stem, sweepIndex: null, spikeNumber: null }
  }

  const separator = primaryRowId.lastIndexOf(':')
  if (separator <= 0) return null
  const stem = primaryRowId.slice(0, separator)
  const spikeNumber = primaryRowId.slice(separator + 1)
  if (!stem || !spikeNumber) return null
  return { stem, sweepIndex: null, spikeNumber: null }
}

/**
 * Build a NicePool selection from main-GUI file / sweep / spike focus.
 *
 * Strategies follow ``selection`` (not table id). See package viewer contract.
 * Uses source row ids only (never invents NicePool aggregate ids).
 *
 * @param options.selection - Table selection grain
 * @param options.rows - Active table rows
 * @param options.rowIdColumn - From ``*.dataset.json``
 * @param options.stem - Selected catalog stem
 * @param options.mode - Selection grain
 * @param options.sweepIndex - 0-based sweep when ``mode === 'sweep'``
 * @param options.spikeNumber - Spike id when ``mode === 'spike'``
 */
export function nicePoolSelectionFromMainGui(options: {
  selection: NicePoolTableSelection
  rows: ReadonlyArray<Record<string, unknown>>
  rowIdColumn: string
  stem: string
  mode: MainGuiSelectionMode
  sweepIndex?: number | null
  spikeNumber?: string | null
}): NicePoolSelection {
  const { selection, rows, rowIdColumn, stem, mode } = options

  if (selection === 'file') {
    const exists = rows.some((row) => asNonemptyString(row.stem) === stem)
    return exists
      ? { primaryRowId: stem, selectedRowIds: [stem] }
      : { primaryRowId: null, selectedRowIds: [] }
  }

  if (selection === 'sweep') {
    const sourceForStem = rows
      .filter((row) => asNonemptyString(row.stem) === stem)
      .map((row) => String(row[rowIdColumn]))
      .filter(Boolean)
    if (!sourceForStem.length) {
      return { primaryRowId: null, selectedRowIds: [] }
    }
    if (mode === 'sweep' || mode === 'spike') {
      const sweepIndex = options.sweepIndex
      if (sweepIndex != null && sweepIndex >= 0) {
        const rowId = sweepRowId(stem, sweepIndex)
        if (sourceForStem.includes(rowId)) {
          return { primaryRowId: rowId, selectedRowIds: [rowId] }
        }
      }
    }
    return {
      primaryRowId: sourceForStem[0] ?? null,
      selectedRowIds: sourceForStem,
    }
  }

  // Source row ids only. Aggregate ids are plot/filter-derived in NicePool and
  // are not always valid for setSelection; keep resolving them on NicePool→GUI.
  const sourceForStem = rows
    .filter((row) => asNonemptyString(row.stem) === stem)
    .map((row) => String(row[rowIdColumn]))
    .filter(Boolean)

  if (mode === 'spike') {
    const spikeNumber = options.spikeNumber ?? null
    if (spikeNumber) {
      const rowId = `${stem}:${spikeNumber}`
      if (sourceForStem.includes(rowId)) {
        return {
          primaryRowId: rowId,
          selectedRowIds: [rowId],
        }
      }
    }
  }

  if (mode === 'sweep' || mode === 'spike') {
    const sweepIndex = options.sweepIndex
    if (sweepIndex != null && sweepIndex >= 0) {
      const sweepRowIds = rows
        .filter(
          (row) =>
            asNonemptyString(row.stem) === stem && asSweepIndex(row.sweep_id) === sweepIndex,
        )
        .map((row) => String(row[rowIdColumn]))
        .filter(Boolean)
      if (!sweepRowIds.length) {
        return { primaryRowId: null, selectedRowIds: [] }
      }
      return {
        primaryRowId: sweepRowIds[0] ?? null,
        selectedRowIds: sweepRowIds,
      }
    }
  }

  if (!sourceForStem.length) {
    return { primaryRowId: null, selectedRowIds: [] }
  }
  return {
    primaryRowId: sourceForStem[0] ?? null,
    selectedRowIds: sourceForStem,
  }
}

/** Empty NicePool selection (no primary, no rows). */
const EMPTY_NICEPOOL_SELECTION: NicePoolSelection = {
  primaryRowId: null,
  selectedRowIds: [],
}

/**
 * Build a NicePool aggregate row id for one group value.
 *
 * Matches NicePool ``aggregateId(groupColumn, value)``:
 * ``aggregate:${groupColumn}:${JSON.stringify(value)}``.
 *
 * @param groupByColumn - Dataset aggregation group column
 * @param value - Group value (e.g. catalog stem)
 * @returns Aggregate row id
 */
export function nicePoolAggregateRowId(groupByColumn: string, value: string): string {
  return `aggregate:${groupByColumn}:${JSON.stringify(value)}`
}

/**
 * Resolve the catalog stem represented by a NicePool selection.
 *
 * @param options.selection - Current NicePool selection
 * @param options.rows - Active table rows
 * @param options.rowIdColumn - From ``*.dataset.json``
 * @returns Stem, or ``null`` when it cannot be resolved
 */
export function stemFromNicePoolSelection(options: {
  selection: NicePoolSelection
  rows: ReadonlyArray<Record<string, unknown>>
  rowIdColumn: string
}): string | null {
  const id = options.selection.primaryRowId ?? options.selection.selectedRowIds[0] ?? null
  if (!id) return null

  const aggregateStem = parseAggregateStem(id)
  if (aggregateStem) return aggregateStem

  const row = findRowById(options.rows, options.rowIdColumn, id)
  if (row) return asNonemptyString(row.stem)

  if (options.rows.some((candidate) => asNonemptyString(candidate.stem) === id)) {
    return id
  }

  const separator = id.lastIndexOf(':')
  if (separator <= 0) return null
  const stem = id.slice(0, separator)
  return stem || null
}

/**
 * Adapt main-GUI → NicePool source selection for the active plot's data level.
 *
 * Aggregate plots draw points with aggregate ids. Source ids from
 * ``nicePoolSelectionFromMainGui`` are kept for source-level plots; when the
 * active plot is aggregate and grouped by ``stem``, replace with the stem's
 * aggregate id. If stem or group column is missing, clear.
 *
 * @param options.selection - Source-id selection from the main GUI bridge
 * @param options.dataLevel - Active plot ``dataLevel``
 * @param options.groupByColumn - Dataset ``aggregation.groupByColumn`` when present
 * @param options.stem - Catalog stem for the selection
 * @returns Selection to pass to NicePool ``setSelection``
 */
export function adaptPackageSelectionForActivePlot(options: {
  selection: NicePoolSelection
  dataLevel: 'source' | 'aggregate'
  groupByColumn: string | null | undefined
  stem: string | null
}): NicePoolSelection {
  if (options.dataLevel !== 'aggregate') {
    return options.selection
  }
  if (!options.stem || options.groupByColumn !== 'stem') {
    return EMPTY_NICEPOOL_SELECTION
  }
  const rowId = nicePoolAggregateRowId('stem', options.stem)
  return { primaryRowId: rowId, selectedRowIds: [rowId] }
}
