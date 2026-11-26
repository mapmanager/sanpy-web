/** Resolve NicePool primary selection → package catalog stem (+ optional sweep/spike). */

export type PackageNicePoolTableId = 'all_spikes' | 'file_summary'

/** Intent applied to the package main GUI from one NicePool selection. */
export interface PackageSelectionIntent {
  stem: string
  /** 0-based sweep index when a source spike row was selected; otherwise null. */
  sweepIndex: number | null
  /** Spike id for signal-viewer scatter highlight; otherwise null. */
  spikeNumber: string | null
}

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
