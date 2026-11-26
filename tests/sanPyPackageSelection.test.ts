import { describe, expect, it } from 'vitest'
import { resolvePackageNicePoolSelection } from '../src/data/sanPyPackageSelection'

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
