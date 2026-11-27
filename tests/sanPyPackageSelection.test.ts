import { describe, expect, it } from 'vitest'
import {
  aggregateStemRowId,
  nicePoolSelectionFromMainGui,
  resolvePackageNicePoolSelection,
} from '../src/data/sanPyPackageSelection'

describe('resolvePackageNicePoolSelection', () => {
  const spikeRows = [
    { rowId: 'recA:0', stem: 'recA', spikeNumber: 0, sweep_id: 14 },
    { rowId: 'recB:1', stem: 'recB', spikeNumber: 1, sweep_id: 3 },
  ]
  const summaryRows = [{ stem: 'recA', rheobase_pa: 40 }]

  it('resolves file_summary row id to stem only', () => {
    expect(
      resolvePackageNicePoolSelection({
        tableId: 'file_summary',
        primaryRowId: 'recA',
        rows: summaryRows,
      }),
    ).toEqual({ stem: 'recA', sweepIndex: null, spikeNumber: null })
  })

  it('resolves aggregate all_spikes id to stem only', () => {
    expect(
      resolvePackageNicePoolSelection({
        tableId: 'all_spikes',
        primaryRowId: 'aggregate:stem:"recB"',
        rows: spikeRows,
      }),
    ).toEqual({ stem: 'recB', sweepIndex: null, spikeNumber: null })
  })

  it('resolves source all_spikes row to stem + sweep + spike', () => {
    expect(
      resolvePackageNicePoolSelection({
        tableId: 'all_spikes',
        primaryRowId: 'recA:0',
        rows: spikeRows,
      }),
    ).toEqual({ stem: 'recA', sweepIndex: 14, spikeNumber: '0' })
  })

  it('soft-fails missing sweep_id to stem without spike focus', () => {
    expect(
      resolvePackageNicePoolSelection({
        tableId: 'all_spikes',
        primaryRowId: 'recC:2',
        rows: [{ rowId: 'recC:2', stem: 'recC', spikeNumber: 2 }],
      }),
    ).toEqual({ stem: 'recC', sweepIndex: null, spikeNumber: null })
  })

  it('returns null for unknown ids', () => {
    expect(
      resolvePackageNicePoolSelection({
        tableId: 'all_spikes',
        primaryRowId: 'missing',
        rows: spikeRows,
      }),
    ).toBeNull()
  })
})

describe('nicePoolSelectionFromMainGui', () => {
  const spikeRows = [
    { rowId: 'recA:0', stem: 'recA', spikeNumber: 0, sweep_id: 1 },
    { rowId: 'recA:1', stem: 'recA', spikeNumber: 1, sweep_id: 1 },
    { rowId: 'recA:2', stem: 'recA', spikeNumber: 2, sweep_id: 2 },
    { rowId: 'recB:0', stem: 'recB', spikeNumber: 0, sweep_id: 0 },
  ]

  it('selects aggregate stem id plus source rows for a file', () => {
    const aggregateId = aggregateStemRowId('recA')
    expect(
      nicePoolSelectionFromMainGui({
        tableId: 'all_spikes',
        rows: spikeRows,
        stem: 'recA',
        mode: 'file',
      }),
    ).toEqual({
      primaryRowId: aggregateId,
      selectedRowIds: [aggregateId, 'recA:0', 'recA:1', 'recA:2'],
    })
  })

  it('selects aggregate plus spike rows for one sweep', () => {
    const aggregateId = aggregateStemRowId('recA')
    expect(
      nicePoolSelectionFromMainGui({
        tableId: 'all_spikes',
        rows: spikeRows,
        stem: 'recA',
        mode: 'sweep',
        sweepIndex: 1,
      }),
    ).toEqual({
      primaryRowId: 'recA:0',
      selectedRowIds: [aggregateId, 'recA:0', 'recA:1'],
    })
  })

  it('selects aggregate plus one spike row', () => {
    const aggregateId = aggregateStemRowId('recA')
    expect(
      nicePoolSelectionFromMainGui({
        tableId: 'all_spikes',
        rows: spikeRows,
        stem: 'recA',
        mode: 'spike',
        spikeNumber: '2',
      }),
    ).toEqual({
      primaryRowId: 'recA:2',
      selectedRowIds: [aggregateId, 'recA:2'],
    })
  })

  it('selects file_summary stem row', () => {
    expect(
      nicePoolSelectionFromMainGui({
        tableId: 'file_summary',
        rows: [{ stem: 'recA' }],
        stem: 'recA',
        mode: 'file',
      }),
    ).toEqual({ primaryRowId: 'recA', selectedRowIds: ['recA'] })
  })
})
