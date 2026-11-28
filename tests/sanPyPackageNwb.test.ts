import { describe, expect, it } from 'vitest'
import {
  PackageNwbFile,
  resolvePackageNwbSource,
  scaleSiToDisplay,
} from '../src/data/sanPyPackageNwb'
import { overlaySeries } from '../src/data/traceOverlays'

describe('scaleSiToDisplay', () => {
  it('scales current-clamp response to mV and command to pA', () => {
    expect([...scaleSiToDisplay(Float64Array.of(0.04), 'current_clamp', 'response')]).toEqual([40])
    expect([...scaleSiToDisplay(Float64Array.of(50e-12), 'current_clamp', 'command')]).toEqual([50])
  })

  it('scales voltage-clamp response to nA and command to mV', () => {
    expect([...scaleSiToDisplay(Float64Array.of(1e-9), 'voltage_clamp', 'response')]).toEqual([1])
    expect([...scaleSiToDisplay(Float64Array.of(0.07), 'voltage_clamp', 'command')]).toEqual([70])
  })
})

describe('resolvePackageNwbSource', () => {
  it('accepts remote DANDI URLs', () => {
    const url = 'https://api.dandiarchive.org/api/assets/abc/download/'
    expect(resolvePackageNwbSource(url)?.href).toBe(url)
  })

  it.each(['../sub-CG/file.nwb', 'file:///tmp/file.nwb', 'https://example.test/file.nwb'])(
    'rejects non-DANDI NWB URLs (%s)',
    (url) => expect(() => resolvePackageNwbSource(url)).toThrow('absolute HTTPS DANDI URL'),
  )
})

describe('remote NWB open', () => {
  it('requires an asset ID on a cold open instead of fetching the whole NWB', async () => {
    const url = new URL('https://dandiarchive.s3.amazonaws.com/blobs/example')
    await expect(PackageNwbFile.open(url)).rejects.toThrow('asset ID is required')
  })
})

describe('package overlay series', () => {
  it('filters spike markers by sweep_id', () => {
    const series = overlaySeries(
      [
        { spikeNumber: 0, sweep_id: 14, threshold_t: 1.5, threshold_v: -30 },
        { spikeNumber: 1, sweep_id: 15, threshold_t: 1.2, threshold_v: -28 },
      ],
      [
        {
          id: 'threshold',
          label: 'Threshold',
          x_result: 'threshold_t',
          y_result: 'threshold_v',
          point_id_result: 'spikeNumber',
          sweep_result: 'sweep_id',
        },
      ],
      14,
      ['#00e5ff'],
    )
    expect(series[0]?.points).toHaveLength(1)
    expect(series[0]?.points[0]).toMatchObject({ x: 1.5, y: -30, id: '0:threshold' })
  })
})
