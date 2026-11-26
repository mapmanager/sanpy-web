/**
 * Icephys NWB helpers shared by the main-thread full-file reader and the
 * range Worker (list sweeps, scale samples, read one sweep).
 */

export type PackageClampMode = 'current_clamp' | 'voltage_clamp'

export interface PackageNwbSweepRef {
  sweepIndex: number
  sweepNumber: number
  responseName: string
  stimulusName: string | null
}

export interface PackageNwbRecording {
  path: string
  mode: PackageClampMode
  sampleCount: number
  rateHz: number
  responseLabel: string
  responseUnit: string
  commandLabel: string
  commandUnit: string
  sweeps: PackageNwbSweepRef[]
}

export interface PackageNwbSweepSamples {
  response: Float64Array
  command: Float64Array | null
}

export type H5Group = {
  keys: () => string[]
  get: (name: string) => H5Group | H5Dataset | undefined
  attrs: Record<string, unknown>
}

export type H5Dataset = {
  value: ArrayLike<number> | number
  shape?: number[]
  attrs: Record<string, unknown>
}

export type H5File = H5Group & { close: () => void }

/**
 * Build a {@link PackageNwbRecording} from an open icephys NWB handle.
 *
 * @param file - Open h5wasm file
 * @param path - Display path (URL href)
 * @returns Recording metadata including ordered sweep refs
 */
export function recordingFromHandle(file: H5File, path: string): PackageNwbRecording {
  const { mode, sweeps } = listSweepRefs(file)
  const first = asGroup(
    asGroup(file.get('acquisition'), 'acquisition').get(sweeps[0]!.responseName),
    sweeps[0]!.responseName,
  )
  const data = asDataset(first.get('data'), 'data')
  const sampleCount = Array.isArray(data.shape)
    ? Number(data.shape[0])
    : datasetValues(data).length
  const rateHz = rateHzFromSeries(first)
  return {
    path,
    mode,
    sampleCount,
    rateHz,
    responseLabel: mode === 'current_clamp' ? 'Vm' : 'Im',
    responseUnit: mode === 'current_clamp' ? 'mV' : 'nA',
    commandLabel: mode === 'current_clamp' ? 'I' : 'Vcmd',
    commandUnit: mode === 'current_clamp' ? 'pA' : 'mV',
    sweeps,
  }
}

/**
 * Read one sweep's response (and optional command) in display units.
 *
 * @param file - Open h5wasm file
 * @param recording - Recording metadata from {@link recordingFromHandle}
 * @param sweepIndex - Zero-based index into ``recording.sweeps``
 * @returns Scaled sample arrays
 */
export function readSweepSamples(
  file: H5File,
  recording: PackageNwbRecording,
  sweepIndex: number,
): PackageNwbSweepSamples {
  const ref = recording.sweeps[sweepIndex]
  if (!ref) throw new Error(`Unknown sweep index ${sweepIndex}`)
  const acquisition = asGroup(file.get('acquisition'), 'acquisition')
  const responseSeries = asGroup(acquisition.get(ref.responseName), ref.responseName)
  const responseData = asDataset(responseSeries.get('data'), `${ref.responseName}/data`)
  const responseSi = scaleStoredToSi(datasetValues(responseData), responseData)
  const response = scaleSiToDisplay(responseSi, recording.mode, 'response')

  let command: Float64Array | null = null
  if (ref.stimulusName) {
    const presentation = stimulusPresentation(file)
    if (presentation?.keys().includes(ref.stimulusName)) {
      const stimSeries = asGroup(presentation.get(ref.stimulusName), ref.stimulusName)
      const stimData = asDataset(stimSeries.get('data'), `${ref.stimulusName}/data`)
      const commandSi = scaleStoredToSi(datasetValues(stimData), stimData)
      command = scaleSiToDisplay(commandSi, recording.mode, 'command')
    }
  }

  return { response, command }
}

/** Match desktop ``fileLoader_nwb`` display units (mV / pA or nA / mV). */
export function scaleSiToDisplay(
  values: Float64Array,
  mode: PackageClampMode,
  kind: 'response' | 'command',
): Float64Array {
  const factor =
    mode === 'current_clamp'
      ? kind === 'response'
        ? 1e3
        : 1e12
      : kind === 'response'
        ? 1e9
        : 1e3
  const out = new Float64Array(values.length)
  for (let index = 0; index < values.length; index += 1) out[index] = values[index]! * factor
  return out
}

function attrString(attrs: Record<string, unknown>, key: string): string | null {
  const raw = attrs[key]
  if (typeof raw === 'string') return raw
  if (raw && typeof raw === 'object' && 'value' in raw) {
    const value = (raw as { value: unknown }).value
    return typeof value === 'string' ? value : value == null ? null : String(value)
  }
  return raw == null ? null : String(raw)
}

function attrNumber(attrs: Record<string, unknown>, key: string): number | null {
  const raw = attrs[key]
  if (typeof raw === 'number' && Number.isFinite(raw)) return raw
  if (raw && typeof raw === 'object' && 'value' in raw) {
    const value = Number((raw as { value: unknown }).value)
    return Number.isFinite(value) ? value : null
  }
  const value = Number(raw)
  return Number.isFinite(value) ? value : null
}

function asGroup(value: H5Group | H5Dataset | undefined, label: string): H5Group {
  if (!value || typeof (value as H5Group).keys !== 'function') {
    throw new Error(`NWB missing group ${label}`)
  }
  return value as H5Group
}

function asDataset(value: H5Group | H5Dataset | undefined, label: string): H5Dataset {
  if (!value || !('value' in value)) throw new Error(`NWB missing dataset ${label}`)
  return value as H5Dataset
}

function neurodataType(group: H5Group): string {
  return attrString(group.attrs, 'neurodata_type') ?? ''
}

function isResponseSeries(typeName: string): boolean {
  return (
    typeName === 'CurrentClampSeries'
    || typeName === 'IZeroClampSeries'
    || typeName === 'VoltageClampSeries'
  )
}

function isStimulusSeries(typeName: string): boolean {
  return typeName === 'CurrentClampStimulusSeries' || typeName === 'VoltageClampStimulusSeries'
}

function clampModeFromResponse(typeName: string): PackageClampMode {
  if (typeName === 'VoltageClampSeries') return 'voltage_clamp'
  return 'current_clamp'
}

function datasetValues(dataset: H5Dataset): Float64Array {
  const raw = dataset.value
  if (typeof raw === 'number') return Float64Array.of(raw)
  return Float64Array.from(raw as ArrayLike<number>)
}

function scaleStoredToSi(values: Float64Array, dataset: H5Dataset): Float64Array {
  const conversion = attrNumber(dataset.attrs, 'conversion') ?? 1
  const offset = attrNumber(dataset.attrs, 'offset') ?? 0
  if (conversion === 1 && offset === 0) return values
  const out = new Float64Array(values.length)
  for (let index = 0; index < values.length; index += 1) {
    out[index] = values[index]! * conversion + offset
  }
  return out
}

function rateHzFromSeries(series: H5Group): number {
  const starting = asDataset(series.get('starting_time'), 'starting_time')
  const rate = attrNumber(starting.attrs, 'rate')
  if (rate === null || rate <= 0) throw new Error('NWB series missing positive starting_time rate')
  return rate
}

function stimulusPresentation(file: H5File): H5Group | null {
  if (!file.keys().includes('stimulus')) return null
  const stimulus = asGroup(file.get('stimulus'), 'stimulus')
  if (stimulus.keys().includes('presentation')) {
    return asGroup(stimulus.get('presentation'), 'stimulus/presentation')
  }
  return stimulus
}

function listSweepRefs(file: H5File): {
  mode: PackageClampMode
  sweeps: PackageNwbSweepRef[]
} {
  if (!file.keys().includes('acquisition')) {
    throw new Error('NWB has no acquisition group')
  }
  const acquisition = asGroup(file.get('acquisition'), 'acquisition')
  const presentation = stimulusPresentation(file)
  const responses = new Map<number, { name: string; typeName: string }>()
  for (const name of acquisition.keys()) {
    const series = asGroup(acquisition.get(name), `acquisition/${name}`)
    const typeName = neurodataType(series)
    if (!isResponseSeries(typeName)) continue
    const sweepNumber = attrNumber(series.attrs, 'sweep_number')
    if (sweepNumber === null || sweepNumber < 0 || !Number.isInteger(sweepNumber)) {
      throw new Error(`NWB acquisition/${name} has invalid sweep_number`)
    }
    if (responses.has(sweepNumber)) {
      throw new Error(`NWB has multiple responses for sweep_number ${sweepNumber}`)
    }
    responses.set(sweepNumber, { name, typeName })
  }
  if (!responses.size) throw new Error('NWB has no usable response sweeps')

  const stimuli = new Map<number, string>()
  if (presentation) {
    for (const name of presentation.keys()) {
      const series = asGroup(presentation.get(name), `stimulus/${name}`)
      const typeName = neurodataType(series)
      if (!isStimulusSeries(typeName)) continue
      const sweepNumber = attrNumber(series.attrs, 'sweep_number')
      if (sweepNumber === null || sweepNumber < 0 || !Number.isInteger(sweepNumber)) continue
      if (!stimuli.has(sweepNumber)) stimuli.set(sweepNumber, name)
    }
  }

  const ordered = [...responses.entries()].sort((left, right) => left[0] - right[0])
  const mode = clampModeFromResponse(ordered[0]![1].typeName)
  for (const [, entry] of ordered) {
    if (clampModeFromResponse(entry.typeName) !== mode) {
      throw new Error('NWB responses use mixed clamp modes')
    }
  }

  const sweeps: PackageNwbSweepRef[] = ordered.map(([sweepNumber, entry], sweepIndex) => {
    const stimulusName =
      stimuli.get(sweepNumber)
      ?? attrString(asGroup(acquisition.get(entry.name), entry.name).attrs, 'stimulus_description')
    const resolvedStimulus =
      stimulusName && presentation?.keys().includes(stimulusName) ? stimulusName : null
    return {
      sweepIndex,
      sweepNumber,
      responseName: entry.name,
      stimulusName: resolvedStimulus,
    }
  })
  return { mode, sweeps }
}
