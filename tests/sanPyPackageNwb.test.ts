import { describe, expect, it } from 'vitest'
import {
  resolvePackageNwbSource,
  resolvePackageNwbUrl,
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

describe('resolvePackageNwbUrl', () => {
  it('resolves mirrored paths that leave sanpy/', () => {
    const url = resolvePackageNwbUrl(
      new URL('https://example.test/dataset/sanpy/'),
      '../sub-CG/file.nwb',
    )
    expect(url.href).toBe('https://example.test/dataset/sub-CG/file.nwb')
  })

  it('encodes # in subject paths so it is not a URL fragment', () => {
    const url = resolvePackageNwbUrl(
      new URL('https://example.test/dataset/sanpy/'),
      '../sub-M#19-29511/sub-M#19-29511_obj-1nl2qam_icephys.nwb',
    )
    expect(url.pathname).toContain('sub-M%2319-29511')
    expect(url.hash).toBe('')
  })
})

describe('resolvePackageNwbSource', () => {
  it('prefers absolute raw_nwb_url over relative path', () => {
    const url = resolvePackageNwbSource(new URL('https://example.test/dataset/sanpy/'), {
      rawNwbUrl: 'https://api.dandiarchive.org/api/assets/abc/download/',
      rawNwbRelpath: '../sub-CG/file.nwb',
    })
    expect(url?.href).toBe('https://api.dandiarchive.org/api/assets/abc/download/')
  })

  it('falls back to package-relative raw_nwb_relpath', () => {
    const url = resolvePackageNwbSource(new URL('https://example.test/dataset/sanpy/'), {
      rawNwbRelpath: '../sub-CG/file.nwb',
    })
    expect(url?.href).toBe('https://example.test/dataset/sub-CG/file.nwb')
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
