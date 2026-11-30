import { describe, expect, it } from 'vitest'
import {
  adaptPackageSelectionForActivePlot,
  nicePoolAggregateRowId,
  nicePoolSelectionFromMainGui,
  resolvePackageNicePoolSelection,
  stemFromNicePoolSelection,
} from '../src/data/sanPyPackageSelection'

describe('resolvePackageNicePoolSelection', () => {
  const spikeRows = [
    { rowId: 'recA:0', stem: 'recA', spikeNumber: 0, sweep_id: 14 },
    { rowId: 'recB:1', stem: 'recB', spikeNumber: 1, sweep_id: 3 },
  ]
  const summaryRows = [{ stem: 'recA', rheobase_pa: 40 }]

  it('resolves file selection row id to stem only', () => {
    expect(
      resolvePackageNicePoolSelection({
        selection: 'file',
        primaryRowId: 'recA',
        rows: summaryRows,
        rowIdColumn: 'stem',
      }),
    ).toEqual({ stem: 'recA', sweepIndex: null, spikeNumber: null })
  })

  it('resolves aggregate spike selection id to stem only', () => {
    expect(
      resolvePackageNicePoolSelection({
        selection: 'spike',
        primaryRowId: 'aggregate:stem:"recB"',
        rows: spikeRows,
        rowIdColumn: 'rowId',
      }),
    ).toEqual({ stem: 'recB', sweepIndex: null, spikeNumber: null })
  })

  it('resolves source spike row to stem + sweep + spike', () => {
    expect(
      resolvePackageNicePoolSelection({
        selection: 'spike',
        primaryRowId: 'recA:0',
        rows: spikeRows,
        rowIdColumn: 'rowId',
      }),
    ).toEqual({ stem: 'recA', sweepIndex: 14, spikeNumber: '0' })
  })

  it('soft-fails missing sweep_id to stem without spike focus', () => {
    expect(
      resolvePackageNicePoolSelection({
        selection: 'spike',
        primaryRowId: 'recC:2',
        rows: [{ rowId: 'recC:2', stem: 'recC', spikeNumber: 2 }],
        rowIdColumn: 'rowId',
      }),
    ).toEqual({ stem: 'recC', sweepIndex: null, spikeNumber: null })
  })

  it('returns null for unknown ids', () => {
    expect(
      resolvePackageNicePoolSelection({
        selection: 'spike',
        primaryRowId: 'missing',
        rows: spikeRows,
        rowIdColumn: 'rowId',
      }),
    ).toBeNull()
  })

  it('resolves sweep selection row to stem + sweep', () => {
    expect(
      resolvePackageNicePoolSelection({
        selection: 'sweep',
        primaryRowId: 'recA:3',
        rows: [{ rowId: 'recA:3', stem: 'recA', sweep_id: 3, qc_passed: true }],
        rowIdColumn: 'rowId',
      }),
    ).toEqual({ stem: 'recA', sweepIndex: 3, spikeNumber: null })
  })
})

describe('nicePoolSelectionFromMainGui', () => {
  const spikeRows = [
    { rowId: 'recA:0', stem: 'recA', spikeNumber: 0, sweep_id: 1 },
    { rowId: 'recA:1', stem: 'recA', spikeNumber: 1, sweep_id: 1 },
    { rowId: 'recA:2', stem: 'recA', spikeNumber: 2, sweep_id: 2 },
    { rowId: 'recB:0', stem: 'recB', spikeNumber: 0, sweep_id: 0 },
  ]

  it('selects source spike rows for a file (no aggregate id)', () => {
    expect(
      nicePoolSelectionFromMainGui({
        selection: 'spike',
        rows: spikeRows,
        rowIdColumn: 'rowId',
        stem: 'recA',
        mode: 'file',
      }),
    ).toEqual({
      primaryRowId: 'recA:0',
      selectedRowIds: ['recA:0', 'recA:1', 'recA:2'],
    })
  })

  it('selects source spike rows for one sweep', () => {
    expect(
      nicePoolSelectionFromMainGui({
        selection: 'spike',
        rows: spikeRows,
        rowIdColumn: 'rowId',
        stem: 'recA',
        mode: 'sweep',
        sweepIndex: 1,
      }),
    ).toEqual({
      primaryRowId: 'recA:0',
      selectedRowIds: ['recA:0', 'recA:1'],
    })
  })

  it('selects one source spike row', () => {
    expect(
      nicePoolSelectionFromMainGui({
        selection: 'spike',
        rows: spikeRows,
        rowIdColumn: 'rowId',
        stem: 'recA',
        mode: 'spike',
        spikeNumber: '2',
      }),
    ).toEqual({
      primaryRowId: 'recA:2',
      selectedRowIds: ['recA:2'],
    })
  })

  it('selects file selection stem row', () => {
    expect(
      nicePoolSelectionFromMainGui({
        selection: 'file',
        rows: [{ stem: 'recA' }],
        rowIdColumn: 'stem',
        stem: 'recA',
        mode: 'file',
      }),
    ).toEqual({ primaryRowId: 'recA', selectedRowIds: ['recA'] })
  })

  it('selects all sweep rows for a file', () => {
    expect(
      nicePoolSelectionFromMainGui({
        selection: 'sweep',
        rows: [
          { rowId: 'recA:0', stem: 'recA', sweep_id: 0 },
          { rowId: 'recA:1', stem: 'recA', sweep_id: 1 },
          { rowId: 'recB:0', stem: 'recB', sweep_id: 0 },
        ],
        rowIdColumn: 'rowId',
        stem: 'recA',
        mode: 'file',
      }),
    ).toEqual({
      primaryRowId: 'recA:0',
      selectedRowIds: ['recA:0', 'recA:1'],
    })
  })

  it('selects one sweep row for a sweep', () => {
    expect(
      nicePoolSelectionFromMainGui({
        selection: 'sweep',
        rows: [
          { rowId: 'recA:0', stem: 'recA', sweep_id: 0 },
          { rowId: 'recA:1', stem: 'recA', sweep_id: 1 },
        ],
        rowIdColumn: 'rowId',
        stem: 'recA',
        mode: 'sweep',
        sweepIndex: 1,
      }),
    ).toEqual({ primaryRowId: 'recA:1', selectedRowIds: ['recA:1'] })
  })
})

describe('stemFromNicePoolSelection', () => {
  const spikeRows = [
    { rowId: 'recA:0', stem: 'recA', spikeNumber: 0, sweep_id: 1 },
    { rowId: 'recA:1', stem: 'recA', spikeNumber: 1, sweep_id: 1 },
  ]

  it('reads stem from a source spike row', () => {
    expect(
      stemFromNicePoolSelection({
        selection: { primaryRowId: 'recA:0', selectedRowIds: ['recA:0', 'recA:1'] },
        rows: spikeRows,
        rowIdColumn: 'rowId',
      }),
    ).toBe('recA')
  })

  it('reads stem from an aggregate id', () => {
    expect(
      stemFromNicePoolSelection({
        selection: {
          primaryRowId: 'aggregate:stem:"recA"',
          selectedRowIds: ['aggregate:stem:"recA"'],
        },
        rows: spikeRows,
        rowIdColumn: 'rowId',
      }),
    ).toBe('recA')
  })
})

describe('adaptPackageSelectionForActivePlot', () => {
  const sourceSelection = {
    primaryRowId: 'recA:0',
    selectedRowIds: ['recA:0', 'recA:1', 'recA:2'],
  }

  it('keeps source ids when the active plot is source-level', () => {
    expect(
      adaptPackageSelectionForActivePlot({
        selection: sourceSelection,
        dataLevel: 'source',
        groupByColumn: 'stem',
        stem: 'recA',
      }),
    ).toEqual(sourceSelection)
  })

  it('maps file selection to the stem aggregate id when aggregate', () => {
    const aggregateId = nicePoolAggregateRowId('stem', 'recA')
    expect(
      adaptPackageSelectionForActivePlot({
        selection: sourceSelection,
        dataLevel: 'aggregate',
        groupByColumn: 'stem',
        stem: 'recA',
      }),
    ).toEqual({ primaryRowId: aggregateId, selectedRowIds: [aggregateId] })
  })

  it('clears when aggregate but stem cannot be mapped', () => {
    expect(
      adaptPackageSelectionForActivePlot({
        selection: sourceSelection,
        dataLevel: 'aggregate',
        groupByColumn: 'stem',
        stem: null,
      }),
    ).toEqual({ primaryRowId: null, selectedRowIds: [] })
  })

  it('keeps stem aggregate when source selection is empty (empty sweep)', () => {
    const aggregateId = nicePoolAggregateRowId('stem', 'recA')
    expect(
      adaptPackageSelectionForActivePlot({
        selection: { primaryRowId: null, selectedRowIds: [] },
        dataLevel: 'aggregate',
        groupByColumn: 'stem',
        stem: 'recA',
      }),
    ).toEqual({ primaryRowId: aggregateId, selectedRowIds: [aggregateId] })
  })

  it('clears when aggregate group column is not stem', () => {
    expect(
      adaptPackageSelectionForActivePlot({
        selection: sourceSelection,
        dataLevel: 'aggregate',
        groupByColumn: 'cell_type',
        stem: 'recA',
      }),
    ).toEqual({ primaryRowId: null, selectedRowIds: [] })
  })
})
