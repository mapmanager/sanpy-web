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
  mode: PackageClampMode
  sampleCount: number
  rateHz: number
}

export interface PackageNwbRecording {
  path: string
  mode: PackageClampMode | 'mixed'
  rateHz: number | null
  sweeps: PackageNwbSweepRef[]
}

export function clampDisplay(mode: PackageClampMode) {
  return mode === 'current_clamp'
    ? { responseLabel: 'Vm', responseUnit: 'mV', commandLabel: 'I', commandUnit: 'pA' }
    : { responseLabel: 'Im', responseUnit: 'nA', commandLabel: 'Vcmd', commandUnit: 'mV' }
}

/** Fixed toolbar order: I-Clamp then V-Clamp. */
const CLAMP_MODE_ORDER: readonly PackageClampMode[] = ['current_clamp', 'voltage_clamp']

/** Short sweep-toolbar label for a clamp mode. */
export function clampModeLabel(mode: PackageClampMode): string {
  return mode === 'current_clamp' ? 'I-Clamp' : 'V-Clamp'
}

/**
 * Distinct clamp modes present in ``sweeps``, in fixed I-Clamp → V-Clamp order.
 *
 * @param sweeps - Sweep refs from an open recording
 */
export function availableClampModes(
  sweeps: readonly Pick<PackageNwbSweepRef, 'mode'>[],
): PackageClampMode[] {
  const present = new Set(sweeps.map((sweep) => sweep.mode))
  return CLAMP_MODE_ORDER.filter((mode) => present.has(mode))
}

/**
 * Absolute ``sweepIndex`` values for one clamp mode (file order).
 *
 * @param sweeps - Sweep refs from an open recording
 * @param mode - Mode to keep
 */
export function sweepsForMode(
  sweeps: readonly PackageNwbSweepRef[],
  mode: PackageClampMode,
): number[] {
  return sweeps.filter((sweep) => sweep.mode === mode).map((sweep) => sweep.sweepIndex)
}

/**
 * Neighbor absolute index within a mode-filtered list, or null at an edge.
 *
 * @param indices - Absolute indices from {@link sweepsForMode}
 * @param current - Current absolute sweep index
 * @param delta - Step direction
 */
export function stepSweepInMode(
  indices: readonly number[],
  current: number,
  delta: -1 | 1,
): number | null {
  if (!indices.length) return null
  const position = indices.indexOf(current)
  if (position < 0) return indices[0]!
  const next = position + delta
  if (next < 0 || next >= indices.length) return null
  return indices[next]!
}

/**
 * Keep ``target`` when it is in ``indices``; otherwise the nearest absolute index.
 *
 * @param indices - Absolute indices from {@link sweepsForMode}
 * @param target - Requested absolute sweep index
 */
export function nearestSweepInMode(indices: readonly number[], target: number): number {
  if (!indices.length) return target
  if (indices.includes(target)) return target
  let best = indices[0]!
  let bestDistance = Math.abs(best - target)
  for (const index of indices) {
    const distance = Math.abs(index - target)
    if (distance < bestDistance) {
      best = index
      bestDistance = distance
    }
  }
  return best
}

/**
 * True when mode-filtered sweeps share one regular X grid (rate + length).
 *
 * Signal-viewer ``setTraces`` / ``addTrace`` require identical ``xStep`` and
 * sample count; All Sweeps may run only when this is true.
 *
 * @param sweeps - Sweep refs from an open recording
 * @param mode - Selected clamp mode
 */
export function modeSweepsShareSignalX(
  sweeps: readonly PackageNwbSweepRef[],
  mode: PackageClampMode,
): boolean {
  const selected = sweeps.filter((sweep) => sweep.mode === mode)
  if (!selected.length) return false
  const first = selected[0]!
  return selected.every(
    (sweep) => sweep.rateHz === first.rateHz && sweep.sampleCount === first.sampleCount,
  )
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
  const sweeps = listSweepRefs(file)
  const first = sweeps[0]!
  return {
    path,
    mode: sweeps.every((sweep) => sweep.mode === first.mode) ? first.mode : 'mixed',
    rateHz: sweeps.every((sweep) => sweep.rateHz === first.rateHz) ? first.rateHz : null,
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
  const response = scaleSiToDisplay(responseSi, ref.mode, 'response')

  let command: Float64Array | null = null
  if (ref.stimulusName) {
    const presentation = stimulusPresentation(file)
    if (presentation?.keys().includes(ref.stimulusName)) {
      const stimSeries = asGroup(presentation.get(ref.stimulusName), ref.stimulusName)
      const stimData = asDataset(stimSeries.get('data'), `${ref.stimulusName}/data`)
      const values = datasetValues(stimData)
      command = ref.mode === 'current_clamp' && isUnscaledPicoampCommand(values, stimData)
        ? values
        : scaleSiToDisplay(scaleStoredToSi(values, stimData), ref.mode, 'command')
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

/**
 * Detect a legacy command already stored in pA despite its amperes label.
 * Require identity calibration and an ampere-impossible peak within a
 * conservative whole-cell pA range. Leave ambiguous values to the file's scale.
 */
function isUnscaledPicoampCommand(values: Float64Array, dataset: H5Dataset): boolean {
  const { attrs } = dataset
  const unit = attrString(attrs, 'unit')?.trim().toLowerCase()
  if (unit !== 'a' && unit !== 'ampere' && unit !== 'amperes') return false
  if (attrNumber(attrs, 'conversion') !== 1 || (attrNumber(attrs, 'offset') ?? 0) !== 0) return false

  let peak = 0
  for (const value of values) {
    if (!Number.isFinite(value)) return false
    peak = Math.max(peak, Math.abs(value))
  }
  return peak >= 1 && peak <= 10_000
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

function listSweepRefs(file: H5File): PackageNwbSweepRef[] {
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

  const stimuli = new Map<string, string>()
  if (presentation) {
    for (const name of presentation.keys()) {
      const series = asGroup(presentation.get(name), `stimulus/${name}`)
      const typeName = neurodataType(series)
      if (!isStimulusSeries(typeName)) continue
      const sweepNumber = attrNumber(series.attrs, 'sweep_number')
      if (sweepNumber === null || sweepNumber < 0 || !Number.isInteger(sweepNumber)) continue
      const mode = typeName === 'VoltageClampStimulusSeries' ? 'voltage_clamp' : 'current_clamp'
      const key = `${sweepNumber}:${mode}`
      if (!stimuli.has(key)) stimuli.set(key, name)
    }
  }

  const ordered = [...responses.entries()].sort((left, right) => left[0] - right[0])
  return ordered.map(([sweepNumber, entry], sweepIndex) => {
    const mode = clampModeFromResponse(entry.typeName)
    const series = asGroup(acquisition.get(entry.name), entry.name)
    const data = asDataset(series.get('data'), 'data')
    const sampleCount = Array.isArray(data.shape) ? Number(data.shape[0]) : datasetValues(data).length
    const candidate = stimuli.get(`${sweepNumber}:${mode}`) ?? attrString(series.attrs, 'stimulus_description')
    const stimulusType = mode === 'current_clamp' ? 'CurrentClampStimulusSeries' : 'VoltageClampStimulusSeries'
    const stimulusName = candidate && presentation?.keys().includes(candidate) &&
      neurodataType(asGroup(presentation.get(candidate), candidate)) === stimulusType ? candidate : null
    return {
      sweepIndex,
      sweepNumber,
      responseName: entry.name,
      stimulusName,
      mode,
      sampleCount,
      rateHz: rateHzFromSeries(series),
    }
  })
}
