/** ``SignalSource`` for one sweep of a package-mirrored NWB recording. */

import type {
  SignalDescription,
  SignalRangeRequest,
  SignalRangeResult,
  SignalSource,
} from '@mapmanager/signal-viewer'
import { abortError, throwIfAborted } from './abortError'
import { clampDisplay } from './packageNwbIcephys'
import type { PackageNwbFile } from './sanPyPackageNwb'
import type { RightAxisSignal } from './sanPyZarrSignalSource'

export class SanPyPackageSignalSource implements SignalSource {
  readonly #nwb: PackageNwbFile
  readonly #sweep: number
  readonly #rightAxisSignal: RightAxisSignal

  constructor(nwb: PackageNwbFile, sweep: number, rightAxisSignal: RightAxisSignal = 'command') {
    this.#nwb = nwb
    this.#sweep = sweep
    this.#rightAxisSignal = rightAxisSignal
  }

  async describe(signal?: AbortSignal): Promise<SignalDescription> {
    throwIfAborted(signal)
    if (this.#nwb.isClosed) throw abortError('Package NWB was closed.')
    const recording = this.#nwb.recording
    const sweep = recording.sweeps[this.#sweep]
    if (!sweep) throw new Error(`Unknown sweep index ${this.#sweep}`)
    const display = clampDisplay(sweep.mode)
    const showCommand = this.#rightAxisSignal === 'command' && sweep.stimulusName !== null
    return {
      id: `${recording.path}:${this.#sweep}:${this.#rightAxisSignal}`,
      sampleCount: sweep.sampleCount,
      xStart: 0,
      xStep: 1 / sweep.rateHz,
      xLabel: 'Time',
      xUnit: 's',
      yAxes: {
        left: { label: display.responseLabel, unit: display.responseUnit },
        ...(showCommand
          ? { right: { label: display.commandLabel, unit: display.commandUnit } }
          : {}),
      },
      series: [
        {
          id: 'raw',
          label: display.responseLabel,
          yAxis: 'left',
          style: { color: '#62d9ff', lineWidth: 1.5 },
        },
        ...(showCommand
          ? [{
              id: 'command',
              label: display.commandLabel,
              yAxis: 'right' as const,
              style: { color: '#ff9f43', lineWidth: 1.25 },
            }]
          : []),
      ],
    }
  }

  async getRange(request: SignalRangeRequest): Promise<SignalRangeResult> {
    throwIfAborted(request.signal)
    if (this.#nwb.isClosed) throw abortError('Package NWB was closed.')
    const samples = await this.#nwb.readSweep(this.#sweep, request.signal)
    throwIfAborted(request.signal)
    const start = request.startSample
    const stop = request.stopSample
    const series = request.seriesIds.map((id) => {
      if (id === 'raw') {
        return { id, kind: 'samples' as const, values: samples.response.subarray(start, stop) }
      }
      if (id === 'command') {
        if (!samples.command) throw new Error(`Sweep ${this.#sweep} has no command series`)
        return { id, kind: 'samples' as const, values: samples.command.subarray(start, stop) }
      }
      throw new Error(`Unknown package trace series: ${id}`)
    })
    return { startSample: start, stopSample: stop, series }
  }
}
