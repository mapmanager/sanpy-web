import { describe, expect, it } from 'vitest'
import {
  PackageNwbFile,
  resolvePackageNwbSource,
  scaleSiToDisplay,
} from '../src/data/sanPyPackageNwb'
import { recordingFromHandle, readSweepSamples, type H5Group, type H5Dataset } from '../src/data/packageNwbIcephys'
import { SanPyPackageSignalSource } from '../src/data/sanPyPackageSignalSource'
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

describe('mixed-clamp NWB sweeps', () => {
  it.each([
    { command: [50e-12, 60e-12], conversion: 1 },
    { command: [50, 60], conversion: 1e-12 },
    { command: [50, 60], conversion: 1 },
  ])('uses each sweep’s calibration and corrects stored pA ($command, $conversion)', async ({ command, conversion }) => {
    function group(children: Record<string, H5Group | H5Dataset>, attrs = {}): H5Group {
      return { keys: () => Object.keys(children), get: (name) => children[name], attrs }
    }
    function series(type: string, number: number, rate: number, values: number[], attrs = {}): H5Group {
      return group({
        data: { value: values, shape: [values.length], attrs },
        starting_time: { value: 0, attrs: { rate } },
      }, { neurodata_type: type, sweep_number: number })
    }
    const file = {
      ...group({
        acquisition: group({
          voltage: series('VoltageClampSeries', 2, 200_000, [1e-9, 2e-9, 3e-9]),
          current: series('CurrentClampSeries', 0, 50_000, [0.04, 0.05]),
        }),
        stimulus: group({ presentation: group({
          wrong: series('CurrentClampStimulusSeries', 2, 200_000, [0, 0, 0]),
          voltage: series('VoltageClampStimulusSeries', 2, 200_000, [0.07, 0.08, 0.09], { unit: 'volts', conversion: 1 }),
          current: series('CurrentClampStimulusSeries', 0, 50_000, command, { unit: 'amperes', conversion, offset: 0 }),
        }) }),
      }),
      close() {},
    }
    const recording = recordingFromHandle(file, 'test.nwb')
    expect(recording).toMatchObject({
      mode: 'mixed', rateHz: null, sweeps: [
        { mode: 'current_clamp', sweepNumber: 0, sampleCount: 2, rateHz: 50_000, stimulusName: 'current' },
        { mode: 'voltage_clamp', sweepNumber: 2, sampleCount: 3, rateHz: 200_000, stimulusName: 'voltage' },
      ],
    })
    expect(readSweepSamples(file, recording, 0).response[0]).toBeCloseTo(40)
    expect(readSweepSamples(file, recording, 0).command?.[0]).toBeCloseTo(50)
    const voltage = readSweepSamples(file, recording, 1)
    expect(voltage.response[0]).toBeCloseTo(1)
    expect(voltage.command?.[0]).toBeCloseTo(70)
    const source = new SanPyPackageSignalSource({ recording, isClosed: false } as PackageNwbFile, 1)
    expect(await source.describe()).toMatchObject({
      sampleCount: 3, xStep: 1 / 200_000, yAxes: {
        left: { label: 'Im', unit: 'nA' }, right: { label: 'Vcmd', unit: 'mV' },
      },
    })
    const stimulus = new SanPyPackageSignalSource(
      { recording, isClosed: false } as PackageNwbFile,
      0,
      'none',
      'stimulus',
    )
    expect(await stimulus.describe()).toMatchObject({
      sampleCount: 2,
      xStep: 1 / 50_000,
      yAxes: { left: { label: 'I', unit: 'pA' } },
      series: [{ id: 'command', yAxis: 'left' }],
    })
    await expect(
      new SanPyPackageSignalSource(
        {
          recording: {
            ...recording,
            sweeps: [{ ...recording.sweeps[0]!, stimulusName: null }],
          },
          isClosed: false,
        } as PackageNwbFile,
        0,
        'none',
        'stimulus',
      ).describe(),
    ).rejects.toThrow('has no stimulus series')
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
