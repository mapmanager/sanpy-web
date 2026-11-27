/** Resolve NicePool primary selection → package catalog stem (+ optional sweep/spike). */

import type { NicePoolSelection } from '@mapmanager/nicepool'

export type PackageNicePoolTableId = 'all_spikes' | 'file_summary'

/** Intent applied to the package main GUI from one NicePool selection. */
export interface PackageSelectionIntent {
  stem: string
  /** 0-based sweep index when a source spike row was selected; otherwise null. */
  sweepIndex: number | null
  /** Spike id for signal-viewer scatter highlight; otherwise null. */
  spikeNumber: string | null
}

/** Main-GUI → NicePool selection grain. */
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

/**
 * Map a NicePool ``primaryRowId`` to a package selection intent.
 *
 * - ``file_summary`` / aggregate ``all_spikes`` → stem only.
 * - ``all_spikes`` source row → stem + sweep + spike when ``sweep_id`` is valid.
 *
 * Args:
 *   tableId: Active NicePool package table.
 *   primaryRowId: NicePool selection id.
 *   rows: Active table rows (pooled CSV).
 *
 * Returns:
 *   Intent, or ``null`` when the id cannot be resolved to a stem.
 */
export function resolvePackageNicePoolSelection(options: {
  tableId: PackageNicePoolTableId
  primaryRowId: string
  rows: ReadonlyArray<Record<string, unknown>>
}): PackageSelectionIntent | null {
  const { tableId, primaryRowId, rows } = options
  if (!primaryRowId) return null

  if (tableId === 'file_summary') {
    const row = findRowById(rows, 'stem', primaryRowId)
    const stem = asNonemptyString(row?.stem) ?? (row ? null : primaryRowId)
    return stem ? { stem, sweepIndex: null, spikeNumber: null } : null
  }

  const aggregateStem = parseAggregateStem(primaryRowId)
  if (aggregateStem) {
    return { stem: aggregateStem, sweepIndex: null, spikeNumber: null }
  }

  const row = findRowById(rows, 'rowId', primaryRowId)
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
 * NicePool aggregate row id when ``aggregation.groupByColumn`` is ``stem``.
 *
 * Matches ``@mapmanager/nicepool`` ``aggregate:${groupColumn}:${JSON.stringify(value)}``.
 *
 * @param stem - Recording stem
 */
export function aggregateStemRowId(stem: string): string {
  return `aggregate:stem:${JSON.stringify(stem)}`
}

/**
 * Build a NicePool selection from main-GUI file / sweep / spike focus.
 *
 * - ``file_summary``: file mode selects the ``stem`` row; sweep/spike fall back to file.
 * - ``all_spikes``: always includes the stem aggregate id (default swarm is
 *   ``dataLevel: aggregate``). File also includes source ``rowId``s; sweep/spike
 *   add the matching source rows so a source-level view still highlights.
 *
 * @param options.tableId - Active NicePool package table
 * @param options.rows - Active table rows
 * @param options.stem - Selected catalog stem
 * @param options.mode - Selection grain
 * @param options.sweepIndex - 0-based sweep when ``mode === 'sweep'``
 * @param options.spikeNumber - Spike id when ``mode === 'spike'``
 */
export function nicePoolSelectionFromMainGui(options: {
  tableId: PackageNicePoolTableId
  rows: ReadonlyArray<Record<string, unknown>>
  stem: string
  mode: MainGuiSelectionMode
  sweepIndex?: number | null
  spikeNumber?: string | null
}): NicePoolSelection {
  const { tableId, rows, stem, mode } = options
  if (tableId === 'file_summary') {
    const exists = rows.some((row) => asNonemptyString(row.stem) === stem)
    return exists
      ? { primaryRowId: stem, selectedRowIds: [stem] }
      : { primaryRowId: null, selectedRowIds: [] }
  }

  const aggregateId = aggregateStemRowId(stem)
  const sourceForStem = rows
    .filter((row) => asNonemptyString(row.stem) === stem)
    .map((row) => String(row.rowId))
    .filter(Boolean)

  if (mode === 'spike') {
    const spikeNumber = options.spikeNumber ?? null
    if (spikeNumber) {
      const rowId = `${stem}:${spikeNumber}`
      if (sourceForStem.includes(rowId)) {
        return {
          primaryRowId: rowId,
          selectedRowIds: [aggregateId, rowId],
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
        .map((row) => String(row.rowId))
        .filter(Boolean)
      return {
        primaryRowId: sweepRowIds[0] ?? aggregateId,
        selectedRowIds: [aggregateId, ...sweepRowIds],
      }
    }
  }

  return {
    primaryRowId: aggregateId,
    selectedRowIds: [aggregateId, ...sourceForStem],
  }
}
