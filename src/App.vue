<script setup lang="ts">
import { BookOpen, ExternalLink, Moon, Sun } from '@lucide/vue'
import { computed, nextTick, onMounted, ref, shallowRef, watch } from 'vue'
import {
  SignalViewerWidget,
  type InMemorySignalSourceOptions,
  type SignalOverlays,
  type SignalSource,
  type SignalSourceInstallOptions,
  type SignalTrace,
  type SignalTraceUpdate,
  type SignalViewport,
} from '@mapmanager/signal-viewer'
import type { NicePoolRow, NicePoolSelection } from '@mapmanager/nicepool'
import CollectionTable from './components/CollectionTable.vue'
import PackageCatalogTable from './components/PackageCatalogTable.vue'
import AppToolbar from './components/AppToolbar.vue'
import AppInformationPanel from './components/AppInformationPanel.vue'
import JsonValuesPanel from './components/JsonValuesPanel.vue'
import ResizableSection from './components/ResizableSection.vue'
import ResultsPanel from './components/ResultsPanel.vue'
import { SanPyDerivativeSignalSource, SanPyZarrSignalSource, type RightAxisSignal } from './data/sanPyZarrSignalSource'
import { abortError, isAbortError, throwIfAborted } from './data/abortError'
import { catalogNeurosiftUrl, neurosiftSweepUrl } from './data/neurosiftLinks'
import type { NwbDownloadUpdate } from './data/nwbRangeSession'
import { PackageNwbFile, resolvePackageNwbSource } from './data/sanPyPackageNwb'
import {
  availableClampModes,
  clampDisplay,
  clampModeLabel,
  modeSweepsShareSignalX,
  nearestSweepInMode,
  stepSweepInMode,
  sweepsForMode,
  type PackageClampMode,
} from './data/packageNwbIcephys'
import { SanPyPackageSignalSource } from './data/sanPyPackageSignalSource'
import { loadSanPyTable, nicePoolRows, type AnalysisRow } from './data/sanPyTable'
import { openSanPyRoot } from './data/collectionEntry'
import { collectionQueryParam } from './data/collectionQueryParam'
import { createDirectoryFetch, directoryPickerSupported, pickTraceCollection } from './data/resourceFetch'
import { dandisetColumns, loadDandiset, type LoadedDandiset } from './data/dandisetLoader'
import {
  catalogHasAnalysis,
  loadSanPyPackage,
  loadSanPyPackageFile,
} from './data/sanPyPackageLoader'
import { shouldPushSelectionToNicePool } from './data/nicePoolSelectionPush'
import {
  nicePoolSelectionFromMainGui,
  resolvePackageNicePoolSelection,
  type MainGuiSelectionMode,
  type PackageSelectionIntent,
} from './data/sanPyPackageSelection'
import {
  loadAnalysisResultDefinitions,
  loadDetectionParameterDefinitions,
  loadDetectionParameters,
  loadMetadataDefinitions,
  loadSanPyMetadata,
  loadSanPyRecording,
  loadTraceOverlays,
} from './data/sanPyZarrLoader'
import { overlaySeries, resultIdFromOverlay } from './data/traceOverlays'
import type {
  LoadedSanPyPackage,
  LoadedSanPyPackageFile,
  LoadedSanPyPackageTable,
} from './models/sanPyPackage'
import type {
  AnalysisResultDefinitions,
  LoadedSanPyCollection,
  MetadataDefinitions,
  SanPyRecording,
  TraceOverlayDefinition,
} from './models/traceCollection'
import { createViewportMirror } from './viewportLink'

interface ViewerApi {
  setSource(source: SignalSource, options?: SignalSourceInstallOptions): Promise<void>
  setTraces(traces: readonly SignalTrace[], options?: InMemorySignalSourceOptions): Promise<void>
  addTrace(trace: SignalTrace): Promise<void>
  updateTrace(id: string, update: SignalTraceUpdate): Promise<void>
  resize(): void
  setOverlays(value: SignalOverlays): void
  setTheme(theme: 'dark' | 'light'): void
  setLegendVisible(visible: boolean): void
  setHoverVisible(visible: boolean): void
  setGridVisible(axis: 'x' | 'y', visible: boolean): void
  setAxisRange(axis: 'right', range: 'auto'): void
  setViewport(viewport: SignalViewport): Promise<void>
  getViewport(): SignalViewport | null
}

const SELECTED_SWEEP_COLOR = '#62d9ff'
const OTHER_SWEEP_COLOR = 'rgba(98, 217, 255, 0.28)'

const source = ref<LoadedSanPyCollection | null>(null)
const packageSource = ref<LoadedSanPyPackage | null>(null)
const dandiset = ref<LoadedDandiset | null>(null)
const dandisetInput = ref('')
const loadedDandisetUrl = computed(() => {
  const remote = dandiset.value
  const value = remote
    ? `https://dandiarchive.org/dandiset/${remote.id}/${remote.version}`
    : packageSource.value?.collection.dandiset?.url
  if (typeof value !== 'string' || !URL.canParse(value)) return null
  const url = new URL(value)
  return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : null
})
const selectedDandiAsset = computed(() => dandiset.value?.assets.get(selectedStem.value ?? ''))
const dandiRowSelectable = () => true
const packageFile = ref<LoadedSanPyPackageFile | null>(null)
const packageNwb = shallowRef<PackageNwbFile | null>(null)
/** Set only after a finished open attempt fails; never during in-flight load. */
const packageNwbError = ref<string | null>(null)
const nwbDownload = ref<NwbDownloadUpdate | null>(null)
const packageNicePoolTableId = ref<string | null>(null)
const packageNicePoolTableOptions = computed(() =>
  (packageSource.value?.nicePoolTables ?? []).map((table) => ({
    id: table.id,
    label: table.label,
  })),
)
const recording = ref<SanPyRecording | null>(null)
const selectedId = ref<string | null>(null)
const selectedStem = ref<string | null>(null)
/** Stems whose NWB finished loading in the current package session (catalog L column). */
const loadedPackageStems = ref<ReadonlySet<string>>(new Set())
const sweep = ref(0)
const channel = ref(0)
const recordingPath = ref<string | null>(null)
const peaks = ref<AnalysisRow[]>([])
const overlayDefinitions = ref<TraceOverlayDefinition[]>([])
const selectedPeakId = ref<string | null>(null)
const loading = ref(false)
/** Footer detail while ``loading`` (e.g. ``Loading CG211_001…``). */
const loadingDetail = ref<string | null>(null)
const error = ref<string | null>(null)
const darkTheme = ref(true)
const theme = computed<'dark' | 'light'>(() => (darkTheme.value ? 'dark' : 'light'))
const viewer = ref<ViewerApi | null>(null)
const stimulusViewer = ref<ViewerApi | null>(null)
const derivativeViewer = ref<ViewerApi | null>(null)
const nicePoolOpen = ref(false)
const NICEPOOL_MIN_WIDTH = 0
const NICEPOOL_MAX_WIDTH = 1200
const NICEPOOL_DEFAULT_WIDTH = 720
const NICEPOOL_CLOSE_WIDTH = 8
const nicePoolWidth = ref(NICEPOOL_DEFAULT_WIDTH)
const nicePoolResizing = ref(false)
let nicePoolDrag: { pointerId: number; startX: number; startWidth: number } | null = null
const appInformationOpen = ref(false)
const experimentalMetadataOpen = ref(false)
const experimentalMetadata = ref<Record<string, unknown>>({})
const experimentalMetadataDefinitions = ref<MetadataDefinitions>({})
const fileMetadataOpen = ref(false)
const fileMetadata = ref<Record<string, unknown>>({})
const fileMetadataDefinitions = ref<MetadataDefinitions>({})
const detectionParametersOpen = ref(false)
const detectionParameters = ref<Record<string, unknown>>({})
const detectionParameterDefinitions = ref<MetadataDefinitions>({})
const analysisResultDefinitions = ref<AnalysisResultDefinitions>({})
const rightAxisSignal = ref<RightAxisSignal>('none')
/** Package NWB: overlay every response sweep (no command / right axis). */
const showAllSweeps = ref(false)
/** Package NWB: clamp mode for sweep nav / All Sweeps (always set while an NWB is open). */
const selectedClampMode = ref<PackageClampMode | null>(null)
/** When true, show the stimulus (command) plot under the response plot. */
const showStimulus = ref(true)
/** When true, file changes keep the signal-viewer X viewport. */
const holdXAxis = ref(false)
/** Main GUI → NicePool selection for package tables. */
const packageNicePoolSelection = ref<NicePoolSelection | null>(null)
/** When true, ResultsPanel writes ``packageNicePoolSelection`` into NicePool. */
const pushPackageSelectionToNicePool = ref(false)
/** When true, ResultsPanel writes ``selectedPeakId`` into NicePool (Zarr). */
const pushSelectedPeakToNicePool = ref(false)
let recordingLoadController: AbortController | null = null
/** Cancels in-flight plot installs (sweep scrub / All Sweeps / file swap). */
let viewerLoadController: AbortController | null = null
let performGeneration = 0
const mirrorViewport = createViewportMirror()
const collectionOpen = computed(() => Boolean(source.value || packageSource.value || dandiset.value))
const detailOpen = computed(() => Boolean(recording.value || packageFile.value || selectedDandiAsset.value))
const panelRecordingName = computed(
  () => recording.value?.name ?? packageFile.value?.fileName ?? String(selectedDandiAsset.value?.row.file ?? 'Recording'),
)
const packageSweepCount = computed(() => packageNwb.value?.recording.sweeps.length ?? 0)
const packageClampModes = computed(() =>
  packageNwb.value ? availableClampModes(packageNwb.value.recording.sweeps) : [],
)
const packageModeSweepIndices = computed(() => {
  const nwb = packageNwb.value
  const mode = selectedClampMode.value
  if (!nwb || !mode) return [] as number[]
  return sweepsForMode(nwb.recording.sweeps, mode)
})
const canPackageSweepPrev = computed(
  () => stepSweepInMode(packageModeSweepIndices.value, sweep.value, -1) != null,
)
const canPackageSweepNext = computed(
  () => stepSweepInMode(packageModeSweepIndices.value, sweep.value, 1) != null,
)
/** All Sweeps needs one shared xStep + length (signal-viewer in-memory contract). */
const packageAllSweepsCompatible = computed(() => {
  const nwb = packageNwb.value
  const mode = selectedClampMode.value
  if (!nwb || !mode) return false
  return modeSweepsShareSignalX(nwb.recording.sweeps, mode)
})
const packageAllSweepsTitle = computed(() =>
  packageAllSweepsCompatible.value
    ? undefined
    : 'All Sweeps needs matching sample rate and length within the selected mode.',
)
/** Neurosift file URL + ``tab=/acquisition/{responseName}`` for the current sweep. */
const packageFileNeurosiftUrl = computed(() =>
  catalogNeurosiftUrl(packageFile.value?.neurosiftUrl ?? selectedDandiAsset.value?.row.neurosift_url),
)
const packageSweepNeurosiftUrl = computed(() => {
  const fileUrl = packageFileNeurosiftUrl.value
  const responseName = packageNwb.value?.recording.sweeps[sweep.value]?.responseName
  if (!fileUrl || !responseName) return null
  return neurosiftSweepUrl(fileUrl, responseName)
})
const niceRows = computed<NicePoolRow[]>(() => nicePoolRows(peaks.value))
const activePackageTable = computed<LoadedSanPyPackageTable | null>(() => {
  if (!packageSource.value || !packageNicePoolTableId.value) return null
  return (
    packageSource.value.nicePoolTables.find((table) => table.id === packageNicePoolTableId.value)
    ?? null
  )
})
const resultsRows = computed<NicePoolRow[]>(() => {
  if (activePackageTable.value) return activePackageTable.value.rows as NicePoolRow[]
  return niceRows.value
})
const resultsTitle = computed(() => {
  if (!packageSource.value) return 'Analysis results'
  return activePackageTable.value?.label ?? 'Analysis results'
})
const selectedSweepHasStimulus = computed(
  () => packageNwb.value?.recording.sweeps[sweep.value]?.stimulusName != null,
)
const rightAxisChoices = computed(() => {
  const choices: Array<{ value: RightAxisSignal; label: string }> = []
  if (packageNwb.value) {
    const selected = packageNwb.value.recording.sweeps[sweep.value]
    if (selected?.stimulusName) {
      choices.push({
        value: 'command',
        label: clampDisplay(selected.mode).commandLabel,
      })
    }
    choices.push({ value: 'none', label: 'None' })
    return choices
  }
  if (recording.value?.command_channels[channel.value]) {
    choices.push({ value: 'command', label: recording.value.command_channels[channel.value]!.name })
  }
  if (channel.value === recording.value?.analysis_channel) {
    choices.push({ value: 'derivative', label: 'Derivative' })
  }
  if (!choices.length) choices.push({ value: 'none', label: 'None' })
  return choices
})
const sweepNumber = computed({
  get: () => sweep.value + 1,
  set: (value: number) => {
    const maximum = recording.value?.dimensions.sweeps ?? (packageSweepCount.value || 1)
    sweep.value = Math.min(maximum, Math.max(1, Math.trunc(value))) - 1
  },
})

function packageFileLabel(): string {
  const row = packageFile.value
  if (row?.fileName) return row.fileName
  const dandiPath = selectedDandiAsset.value?.row.file
  if (typeof dandiPath === 'string') return dandiPath
  if (selectedStem.value) return selectedStem.value
  return 'file'
}

function setLoadingDetail(detail: string | null): void {
  loadingDetail.value = detail
}

async function selectSweep(value: number): Promise<void> {
  if (packageNwb.value && selectedClampMode.value) {
    const requested = Math.min(packageSweepCount.value, Math.max(1, Math.trunc(value))) - 1
    sweep.value = nearestSweepInMode(packageModeSweepIndices.value, requested)
  } else {
    sweepNumber.value = value
  }
  selectedPeakId.value = null
  if (packageNwb.value && showAllSweeps.value) {
    setLoadingDetail(`Loading ${packageFileLabel()} sweep ${value}…`)
    loading.value = true
    try {
      await highlightAllSweepsSelection()
      syncNicePoolFromMainGui('sweep')
    } finally {
      loading.value = false
      setLoadingDetail(null)
    }
    return
  }
  setLoadingDetail(`Loading ${packageFileLabel()} sweep ${value}…`)
  loading.value = true
  try {
    await reloadPackageOrZarrViewer(true)
    syncNicePoolFromMainGui('sweep')
  } finally {
    loading.value = false
    setLoadingDetail(null)
  }
}

/**
 * Push main-GUI file/sweep/spike focus into NicePool (package tables only).
 *
 * @param mode - Selection grain
 */
function syncNicePoolFromMainGui(mode: MainGuiSelectionMode): void {
  const table = activePackageTable.value
  const stem = selectedStem.value
  if (!packageSource.value || !table || !stem) {
    pushPackageSelectionToNicePool.value = shouldPushSelectionToNicePool('nicepool')
    packageNicePoolSelection.value = null
    return
  }
  pushPackageSelectionToNicePool.value = shouldPushSelectionToNicePool('main-gui')
  packageNicePoolSelection.value = nicePoolSelectionFromMainGui({
    selection: table.selection,
    rows: table.rows,
    rowIdColumn: table.dataset.rowIdColumn,
    stem,
    mode,
    sweepIndex: sweep.value,
    spikeNumber: selectedPeakId.value,
  })
}

async function toggleAllSweeps(event: Event): Promise<void> {
  const enabled = (event.target as HTMLInputElement).checked
  if (enabled && !packageAllSweepsCompatible.value) {
    ;(event.target as HTMLInputElement).checked = false
    showAllSweeps.value = false
    return
  }
  showAllSweeps.value = enabled
  if (!packageNwb.value) return
  if (showAllSweeps.value) rightAxisSignal.value = 'none'
  setLoadingDetail(
    showAllSweeps.value
      ? `Loading ${packageFileLabel()} all sweeps…`
      : `Loading ${packageFileLabel()}…`,
  )
  loading.value = true
  try {
    await reloadPackageOrZarrViewer(false)
  } finally {
    loading.value = false
    setLoadingDetail(null)
  }
}

async function changeClampMode(event: Event): Promise<void> {
  if (!packageNwb.value) return
  const mode = (event.target as HTMLSelectElement).value as PackageClampMode
  selectedClampMode.value = mode
  showAllSweeps.value = false
  const first = packageModeSweepIndices.value[0]
  if (first == null) return
  await selectSweep(first + 1)
}

async function stepPackageSweep(delta: -1 | 1): Promise<void> {
  const next = stepSweepInMode(packageModeSweepIndices.value, sweep.value, delta)
  if (next == null) return
  await selectSweep(next + 1)
}

async function toggleStimulus(event: Event): Promise<void> {
  showStimulus.value = (event.target as HTMLInputElement).checked
  if (!packageNwb.value || !showStimulus.value) return
  setLoadingDetail(`Loading ${packageFileLabel()} stimulus…`)
  loading.value = true
  try {
    await nextTick()
    configureViewer(stimulusViewer.value)
    if (showAllSweeps.value) await reloadPackageOrZarrViewer(true)
    else await setStimulusViewerSource(true)
  } finally {
    loading.value = false
    setLoadingDetail(null)
  }
}

/**
 * Single-flight viewer reload: abort the previous plot install before starting.
 *
 * @param preserveViewport - Keep X viewport when true
 */
async function reloadPackageOrZarrViewer(preserveViewport: boolean): Promise<void> {
  viewerLoadController?.abort()
  const controller = new AbortController()
  viewerLoadController = controller
  try {
    // File switches remount SignalViewerWidget with packageNwb; wait so ref exists.
    await nextTick()
    throwIfAborted(controller.signal)
    if (packageNwb.value && showAllSweeps.value) {
      await loadAllSweepsPlot(controller.signal)
      return
    }
    await updateViewer(preserveViewport, controller.signal)
  } catch (reason) {
    if (!isAbortError(reason)) throw reason
  } finally {
    if (viewerLoadController === controller) viewerLoadController = null
  }
}

function sweepTraceStyle(sweepIndex: number): { color: string; lineWidth: number } {
  const selected = sweepIndex === sweep.value
  return {
    color: selected ? SELECTED_SWEEP_COLOR : OTHER_SWEEP_COLOR,
    lineWidth: selected ? 1.75 : 1,
  }
}

/**
 * Clear the stimulus plot when the current sweep has no command series.
 *
 * @param widget - Stimulus viewer API
 * @param path - Recording path used in the empty source id
 * @param display - Clamp labels when known
 */
async function clearStimulusViewer(
  widget: ViewerApi,
  path: string,
  display: { commandLabel: string; commandUnit: string } | null,
): Promise<void> {
  await widget.setTraces([], {
    id: `${path}:stimulus-empty`,
    xLabel: 'Time',
    xUnit: 's',
    yAxes: {
      left: {
        label: display?.commandLabel ?? 'Stimulus',
        unit: display?.commandUnit ?? '',
      },
    },
  })
  widget.resize()
}

/**
 * Load every response sweep into ``setTraces`` (progressive addTrace).
 * When the Stimulus plot is visible, also overlay command traces (skip missing).
 *
 * @param signal - Abort when the user scrubs, toggles, or changes file
 */
async function loadAllSweepsPlot(signal: AbortSignal): Promise<void> {
  const nwb = packageNwb.value
  const widget = viewer.value
  const mode = selectedClampMode.value
  if (!nwb || !widget || !mode) return
  throwIfAborted(signal)
  const recording = nwb.recording
  if (!modeSweepsShareSignalX(recording.sweeps, mode)) return
  const indices = sweepsForMode(recording.sweeps, mode)
  const firstIndex = indices[0]
  if (firstIndex == null) return
  const display = clampDisplay(mode)
  const stimulusWidget = showStimulus.value ? stimulusViewer.value : null
  const firstRef = recording.sweeps[firstIndex]!

  const first = await nwb.readSweep(firstIndex, signal)
  throwIfAborted(signal)
  const base: SignalTrace = {
    id: `sweep-${firstIndex}`,
    label: `Sweep ${firstIndex + 1}`,
    values: first.response,
    xStart: 0,
    xStep: 1 / firstRef.rateHz,
    yAxis: 'left',
    style: sweepTraceStyle(firstIndex),
  }
  const options: InMemorySignalSourceOptions = {
    id: `${recording.path}:all-sweeps:${mode}`,
    xLabel: 'Time',
    xUnit: 's',
    yAxes: {
      left: { label: display.responseLabel, unit: display.responseUnit },
    },
  }
  await widget.setTraces([base], options)
  widget.setOverlays({ scatterSeries: scatterSeries(), selectedPointId: defaultOverlayPointId(selectedPeakId.value) })
  widget.resize()

  let stimulusBaseSet = false
  const stimulusOptions: InMemorySignalSourceOptions = {
    id: `${recording.path}:all-sweeps-stimulus:${mode}`,
    xLabel: 'Time',
    xUnit: 's',
    yAxes: {
      left: { label: display.commandLabel, unit: display.commandUnit },
    },
  }
  if (stimulusWidget && first.command) {
    await stimulusWidget.setTraces(
      [{
        id: `sweep-${firstIndex}`,
        label: `Sweep ${firstIndex + 1}`,
        values: first.command,
        xStart: 0,
        xStep: 1 / firstRef.rateHz,
        yAxis: 'left',
        style: sweepTraceStyle(firstIndex),
      }],
      stimulusOptions,
    )
    stimulusWidget.resize()
    stimulusBaseSet = true
  }

  for (const index of indices.slice(1)) {
    throwIfAborted(signal)
    const samples = await nwb.readSweep(index, signal)
    throwIfAborted(signal)
    const sweepRef = recording.sweeps[index]!
    await widget.addTrace({
      id: `sweep-${index}`,
      label: `Sweep ${index + 1}`,
      values: samples.response,
      xStart: 0,
      xStep: 1 / sweepRef.rateHz,
      yAxis: 'left',
      style: sweepTraceStyle(index),
    })
    if (stimulusWidget && samples.command) {
      const stimTrace: SignalTrace = {
        id: `sweep-${index}`,
        label: `Sweep ${index + 1}`,
        values: samples.command,
        xStart: 0,
        xStep: 1 / sweepRef.rateHz,
        yAxis: 'left',
        style: sweepTraceStyle(index),
      }
      if (!stimulusBaseSet) {
        await stimulusWidget.setTraces([stimTrace], stimulusOptions)
        stimulusWidget.resize()
        stimulusBaseSet = true
      } else {
        await stimulusWidget.addTrace(stimTrace)
      }
    }
  }
  if (stimulusWidget && !stimulusBaseSet) {
    await clearStimulusViewer(stimulusWidget, recording.path, display)
  }
}

/** Restyle All Sweeps traces so the selected sweep stands out (no reload). */
async function highlightAllSweepsSelection(): Promise<void> {
  const nwb = packageNwb.value
  const widget = viewer.value
  if (!nwb || !widget) return
  const indices = packageModeSweepIndices.value
  const updates = indices.map((index) =>
    widget.updateTrace(`sweep-${index}`, { style: sweepTraceStyle(index) }),
  )
  const stimulusWidget = showStimulus.value ? stimulusViewer.value : null
  const stimulusUpdates = stimulusWidget
    ? indices.map(async (index) => {
        try {
          await stimulusWidget.updateTrace(`sweep-${index}`, { style: sweepTraceStyle(index) })
        } catch {
          // Sweep may lack stimulus and was skipped during All Sweeps load.
        }
      })
    : []
  await Promise.all([...updates, ...stimulusUpdates])
  widget.setOverlays({ scatterSeries: scatterSeries(), selectedPointId: defaultOverlayPointId(selectedPeakId.value) })
}

function closePackageNwb(): void {
  nwbDownload.value = null
  viewerLoadController?.abort()
  viewerLoadController = null
  packageNwb.value?.close()
  packageNwb.value = null
  selectedClampMode.value = null
}

function clearDetailState(): void {
  recordingLoadController?.abort()
  recordingLoadController = null
  selectedId.value = null
  selectedStem.value = null
  recording.value = null
  recordingPath.value = null
  packageFile.value = null
  packageNwbError.value = null
  pushPackageSelectionToNicePool.value = shouldPushSelectionToNicePool('nicepool')
  packageNicePoolSelection.value = null
  closePackageNwb()
  peaks.value = []
  overlayDefinitions.value = []
  experimentalMetadata.value = {}
  experimentalMetadataDefinitions.value = {}
  fileMetadata.value = {}
  fileMetadataDefinitions.value = {}
  detectionParameters.value = {}
  detectionParameterDefinitions.value = {}
  analysisResultDefinitions.value = {}
  pushSelectedPeakToNicePool.value = shouldPushSelectionToNicePool('nicepool')
  selectedPeakId.value = null
}

async function openPackageCollection(next: LoadedSanPyPackage): Promise<void> {
  dandiset.value = null
  source.value = null
  recording.value = null
  recordingPath.value = null
  packageSource.value = next
  packageNicePoolTableId.value = next.nicePoolTables[0]?.id ?? null
  loadedPackageStems.value = new Set()
  clearDetailState()
  const firstAnalyzed = next.catalogRows.find((row) => catalogHasAnalysis(row))
  const stem = typeof firstAnalyzed?.stem === 'string' ? firstAnalyzed.stem : null
  if (stem) await selectPackageFile(stem)
}

async function openZarrCollection(next: LoadedSanPyCollection): Promise<void> {
  dandiset.value = null
  packageSource.value = null
  loadedPackageStems.value = new Set()
  source.value = next
  clearDetailState()
  const firstId = next.collection.members[0]?.id
  if (firstId) await selectRecording(firstId)
}

function replaceCollectionQueryParam(collectionUrl: string | null): void {
  const page = new URL(location.href)
  if (collectionUrl) page.searchParams.set('collection', collectionUrl)
  else page.searchParams.delete('collection')
  history.replaceState(null, '', page)
}

/** Hard-coded header samples (package vs remote Dandiset). */
const DEFAULT_SAMPLE_COLLECTION_URL =
  'https://data.mapmanager.net/sanpy-web/datasets/001261_dandi_export/'

type SampleOpenOption =
  | { id: string; label: string; kind: 'collection'; url: string }
  | { id: string; label: string; kind: 'dandiset'; dandisetId: string }

const SAMPLE_OPEN_OPTIONS: SampleOpenOption[] = [
  {
    id: '001261-analysis',
    label: 'Dandiset 001261 Analysis',
    kind: 'collection',
    url: DEFAULT_SAMPLE_COLLECTION_URL,
  },
  {
    id: '001261-dandiset',
    label: 'Dandiset 001261',
    kind: 'dandiset',
    dandisetId: '001261',
  },
]

const selectedSampleId = ref('')

async function openRemoteCollection(collectionUrl: string): Promise<void> {
  await perform(async () => {
    setLoadingDetail('Loading collection…')
    closeMetadataPanels()
    nicePoolOpen.value = false
    const opened = await openSanPyRoot(collectionUrl)
    if (opened.kind === 'package') await openPackageCollection(opened.loaded)
    else await openZarrCollection(opened.loaded)
    replaceCollectionQueryParam(collectionUrl)
  })
}

async function openCollectionFromQuery(): Promise<void> {
  let collectionUrl: string | null
  try {
    collectionUrl = collectionQueryParam(location.href)
  } catch (reason) {
    error.value = reason instanceof Error ? reason.message : String(reason)
    return
  }
  if (!collectionUrl) {
    selectedSampleId.value = SAMPLE_OPEN_OPTIONS[0]!.id
    await openRemoteCollection(DEFAULT_SAMPLE_COLLECTION_URL)
    return
  }
  await openRemoteCollection(collectionUrl)
}

onMounted(() => {
  void openCollectionFromQuery()
})

async function openRemoteDandiset(): Promise<void> {
  await perform(async () => {
    setLoadingDetail('Loading Dandiset catalog…')
    const next = await loadDandiset(dandisetInput.value)
    clearDetailState()
    closeMetadataPanels()
    nicePoolOpen.value = false
    source.value = null
    packageSource.value = null
    loadedPackageStems.value = new Set()
    dandiset.value = next
    replaceCollectionQueryParam(null)
  })
}

async function openSelectedSample(): Promise<void> {
  const sample = SAMPLE_OPEN_OPTIONS.find((item) => item.id === selectedSampleId.value)
  if (!sample) return
  if (sample.kind === 'collection') {
    await openRemoteCollection(sample.url)
    return
  }
  dandisetInput.value = sample.dandisetId
  await openRemoteDandiset()
}

function markPackageStemLoaded(stem: string): void {
  const next = new Set(loadedPackageStems.value)
  next.add(stem)
  loadedPackageStems.value = next
}

function selectPackageNicePoolTable(id: string): void {
  if (!packageSource.value?.nicePoolTables.some((table) => table.id === id)) return
  packageNicePoolTableId.value = id
  if (!selectedStem.value) return
  syncNicePoolFromMainGui(selectedPeakId.value ? 'spike' : 'file')
}

async function openFolder(): Promise<void> {
  await perform(async () => {
    const handle = await pickTraceCollection()
    const root = new URL(`https://local.sanpy/${encodeURIComponent(handle.name)}/`)
    const collection = await loadSanPyPackage(root, createDirectoryFetch(handle, root))
    await openPackageCollection(collection)
    replaceCollectionQueryParam(null)
  })
}

async function selectRecording(id: string): Promise<void> {
  const collection = source.value
  if (!collection) return
  recordingLoadController?.abort()
  const controller = new AbortController()
  recordingLoadController = controller
  await perform(async () => {
    const member = collection.collection.members.find((item) => item.id === id)
    if (!member) throw new Error(`Unknown recording ${id}`)
    const nextRecording = await loadSanPyRecording(collection, member.recording, controller.signal)
    const [
      nextPeaks,
      nextExperimentalMetadata,
      nextExperimentalDefinitions,
      nextFileMetadata,
      nextFileDefinitions,
      nextDetectionParameters,
      nextDetectionDefinitions,
      nextDefinitions,
      nextOverlays,
    ] = await Promise.all([
      loadSanPyTable(collection, member.recording, nextRecording.resources.analysis_results, controller.signal),
      loadSanPyMetadata(collection, member.recording, nextRecording.resources.experimental_metadata, controller.signal),
      loadMetadataDefinitions(
        collection,
        member.recording,
        nextRecording.resources.experimental_metadata_definitions,
        controller.signal,
      ),
      loadSanPyMetadata(collection, member.recording, nextRecording.resources.file_metadata, controller.signal),
      loadMetadataDefinitions(
        collection,
        member.recording,
        nextRecording.resources.file_metadata_definitions,
        controller.signal,
      ),
      loadDetectionParameters(collection, member.recording, nextRecording.resources.detection_parameters, controller.signal),
      loadDetectionParameterDefinitions(
        collection,
        member.recording,
        nextRecording.resources.detection_parameter_definitions,
        controller.signal,
      ),
      loadAnalysisResultDefinitions(
        collection,
        member.recording,
        nextRecording.resources.analysis_result_definitions,
        controller.signal,
      ),
      loadTraceOverlays(collection, member.recording, nextRecording.resources.trace_overlays, controller.signal),
    ])
    if (controller.signal.aborted) return
    recording.value = nextRecording
    recordingPath.value = member.recording
    selectedId.value = id
    sweep.value = 0
    channel.value = 0
    selectedPeakId.value = null
    peaks.value = nextPeaks
    experimentalMetadata.value = nextExperimentalMetadata
    experimentalMetadataDefinitions.value = nextExperimentalDefinitions
    fileMetadata.value = nextFileMetadata
    fileMetadataDefinitions.value = nextFileDefinitions
    detectionParameters.value = nextDetectionParameters
    detectionParameterDefinitions.value = nextDetectionDefinitions
    analysisResultDefinitions.value = nextDefinitions
    overlayDefinitions.value = nextOverlays.overlays
    await reloadPackageOrZarrViewer(false)
  })
  if (recordingLoadController === controller) recordingLoadController = null
}

function packageFocusFromIntent(
  intent: PackageSelectionIntent,
  sweepCount: number,
): { sweepIndex: number; spikeNumber: string | null } {
  if (
    intent.spikeNumber !== null
    && intent.sweepIndex !== null
    && intent.sweepIndex < sweepCount
  ) {
    return { sweepIndex: intent.sweepIndex, spikeNumber: intent.spikeNumber }
  }
  return { sweepIndex: 0, spikeNumber: null }
}

/** Apply NicePool package selection: file (+ optional sweep/spike) in one viewer update. */
async function applyPackageSelection(intent: PackageSelectionIntent): Promise<void> {
  // Caller must refresh packageNicePoolSelection first. selectPackageFile still
  // uses syncNicePool: false so load does not overwrite aggregate plot ids with
  // source ids; the bridge update in onPackageNicePoolSelect keeps stem-change
  // echoes aligned with the NicePool click.
  if (selectedStem.value === intent.stem && packageFile.value) {
    if (intent.sweepIndex === null && intent.spikeNumber === null) return
    const focus = packageFocusFromIntent(intent, packageSweepCount.value)
    const sweepChanged = focus.sweepIndex !== sweep.value
    sweep.value = focus.sweepIndex
    selectedPeakId.value = focus.spikeNumber
    if (packageNwb.value && showAllSweeps.value) {
      await highlightAllSweepsSelection()
      return
    }
    if (sweepChanged || !viewer.value) await reloadPackageOrZarrViewer(true)
    else {
      viewer.value.setOverlays({
        scatterSeries: scatterSeries(),
        selectedPointId: defaultOverlayPointId(selectedPeakId.value),
      })
    }
    return
  }
  await selectPackageFile(intent.stem, intent, { syncNicePool: false })
}

async function onPackageNicePoolSelect(primaryRowId: string): Promise<void> {
  if (!packageSource.value || !activePackageTable.value) return
  const intent = resolvePackageNicePoolSelection({
    selection: activePackageTable.value.selection,
    primaryRowId,
    rows: activePackageTable.value.rows,
    rowIdColumn: activePackageTable.value.dataset.rowIdColumn,
  })
  if (!intent) return
  // Bookkeeping only: keep the bridge on the NicePool primary so a stem change
  // during applyPackageSelection does not retain a stale catalog id. Do not push
  // — SanPy may navigate from primary only while NicePool keeps multi-select.
  pushPackageSelectionToNicePool.value = shouldPushSelectionToNicePool('nicepool')
  packageNicePoolSelection.value = {
    primaryRowId,
    selectedRowIds: [primaryRowId],
  }
  await applyPackageSelection(intent)
}

function onResultsSelect(id: string): void {
  if (packageSource.value) {
    void onPackageNicePoolSelect(id)
    return
  }
  selectPeak(id, { syncNicePool: false })
}

async function selectPackageFile(
  stem: string,
  focus: PackageSelectionIntent | null = null,
  options?: { syncNicePool?: boolean },
): Promise<void> {
  const collection = packageSource.value
  const remote = dandiset.value
  if (!collection && !remote) return
  const asset = remote?.assets.get(stem)
  const syncNicePool = options?.syncNicePool !== false
  recordingLoadController?.abort()
  closePackageNwb()
  const controller = new AbortController()
  recordingLoadController = controller
  selectedStem.value = stem
  if (asset) {
    fileMetadata.value = asset.fileMetadata
    experimentalMetadata.value = asset.experimentalMetadata
  }
  packageNwbError.value = null
  const row = asset?.row ?? collection?.catalogRows.find((item) => item.stem === stem)
  const label = typeof row?.file === 'string' && row.file ? row.file : stem
  await perform(async () => {
    setLoadingDetail(`Loading ${label}…`)
    if (!row) throw new Error(`Unknown catalog stem ${stem}`)
    const signal = controller.signal
    const analysis = collection ? loadSanPyPackageFile(collection, row, signal).then(
      (file) => ({ file }),
      (error: unknown) => ({ error }),
    ) : null
    let nextNwb: PackageNwbFile | null = null
    try {
      const nwbUrl = resolvePackageNwbSource(row.raw_nwb_url)
      if (!nwbUrl) throw new Error('The catalog row has no remote DANDI NWB URL.')
      nextNwb = await PackageNwbFile.open(nwbUrl, signal, {
        assetId: typeof row.asset_id === 'string' ? row.asset_id : null,
        fileSize: asset && typeof row.size === 'number' ? row.size : undefined,
        dandisetId: row.dandiset_id == null ? null : String(row.dandiset_id).padStart(6, '0'),
        onDownloadUpdate: (update) => {
          if (!signal.aborted && packageSource.value === collection && dandiset.value === remote && selectedStem.value === stem) {
            nwbDownload.value = update
          }
        },
      })
    } catch (error) {
      if (isAbortError(error) || signal.aborted) throw abortError()
      packageNwbError.value = error instanceof Error ? error.message : String(error)
    }
    if (signal.aborted || selectedStem.value !== stem) {
      nextNwb?.close()
      throw abortError()
    }
    const resolvedFocus = packageFocusFromIntent(
      focus ?? { stem, sweepIndex: null, spikeNumber: null },
      nextNwb?.recording.sweeps.length ?? 0,
    )
    packageFile.value = null
    packageNwb.value = nextNwb
    peaks.value = []
    overlayDefinitions.value = collection?.traceOverlays ?? []
    sweep.value = resolvedFocus.sweepIndex
    selectedPeakId.value = resolvedFocus.spikeNumber
    channel.value = 0
    selectedClampMode.value = nextNwb?.recording.sweeps[resolvedFocus.sweepIndex]?.mode
      ?? nextNwb?.recording.sweeps[0]?.mode
      ?? null
    if (nextNwb && selectedClampMode.value) {
      const modeIndices = sweepsForMode(nextNwb.recording.sweeps, selectedClampMode.value)
      sweep.value = nearestSweepInMode(modeIndices, resolvedFocus.sweepIndex)
      if (!modeSweepsShareSignalX(nextNwb.recording.sweeps, selectedClampMode.value)) {
        showAllSweeps.value = false
      }
    }
    rightAxisSignal.value = 'none'
    if (nextNwb) {
      setLoadingDetail(
        showAllSweeps.value
          ? `Loading ${label} all sweeps…`
          : `Loading ${label} sweep ${resolvedFocus.sweepIndex + 1}…`,
      )
      await reloadPackageOrZarrViewer(holdXAxis.value)
      throwIfAborted(signal)
      markPackageStemLoaded(stem)
    }
    if (asset) {
      if (nextNwb) {
        asset.row.recording_mode = nextNwb.recording.mode === 'mixed' ? 'Mixed clamp'
          : nextNwb.recording.mode === 'voltage_clamp' ? 'Voltage clamp' : 'Current clamp'
        asset.row.sweeps = nextNwb.recording.sweeps.length
        asset.row.sample_rate = nextNwb.recording.rateHz ?? 'Varies by sweep'
      }
      experimentalMetadata.value = asset.experimentalMetadata
      fileMetadata.value = {
        ...asset.fileMetadata,
        ...(nextNwb ? {
          'Clamp mode': nextNwb.recording.mode,
          Sweeps: nextNwb.recording.sweeps.length,
          'Sample rate (Hz)': nextNwb.recording.rateHz ?? 'Varies by sweep',
        } : {}),
      }
      return
    }
    const result = await analysis
    if (!result) return
    throwIfAborted(signal)
    if ('error' in result) throw result.error
    const next = result.file
    packageFile.value = next
    peaks.value = next.spikes
    experimentalMetadata.value = next.experimentalMetadata
    experimentalMetadataDefinitions.value = next.experimentalMetadataDefinitions
    fileMetadata.value = next.fileMetadata
    fileMetadataDefinitions.value = next.fileMetadataDefinitions
    detectionParameters.value = next.spikeParams
    detectionParameterDefinitions.value = next.spikeParamsDefinitions
    viewer.value?.setOverlays({
      scatterSeries: scatterSeries(),
      selectedPointId: defaultOverlayPointId(selectedPeakId.value),
    })
    if (syncNicePool) {
      syncNicePoolFromMainGui(resolvedFocus.spikeNumber ? 'spike' : 'file')
    }
  })
  if (recordingLoadController === controller) recordingLoadController = null
}

async function setViewerSource(
  widget: ViewerApi,
  nextSource: SignalSource,
  options?: SignalSourceInstallOptions,
): Promise<void> {
  await widget.setSource(nextSource, options)
  widget.resize()
}

async function setPrimaryViewerSource(widget: ViewerApi, preserveViewport: boolean): Promise<void> {
  const previousViewport = preserveViewport ? widget.getViewport() : null
  const overlayOptions = {
    overlays: { scatterSeries: scatterSeries(), selectedPointId: defaultOverlayPointId(selectedPeakId.value) },
    ...(previousViewport ? { initialViewport: previousViewport } : {}),
  }
  if (packageNwb.value) {
    const traceSource = new SanPyPackageSignalSource(packageNwb.value, sweep.value, rightAxisSignal.value)
    await setViewerSource(widget, traceSource, overlayOptions)
    return
  }
  if (!source.value || !recording.value || !recordingPath.value) return
  const selection = { sweep: sweep.value, channel: channel.value }
  const traceSource = new SanPyZarrSignalSource(
    source.value,
    recordingPath.value,
    recording.value,
    selection,
    rightAxisSignal.value,
  )
  await setViewerSource(widget, traceSource, overlayOptions)
}

/**
 * Install stimulus/command as the left series on the companion package plot.
 *
 * @param preserveViewport - Keep X viewport when true (prefer primary viewport when linked)
 */
async function setStimulusViewerSource(preserveViewport: boolean): Promise<void> {
  const widget = stimulusViewer.value
  const nwb = packageNwb.value
  if (!widget || !nwb || !showStimulus.value) return
  const sweepRef = nwb.recording.sweeps[sweep.value]
  const display = sweepRef ? clampDisplay(sweepRef.mode) : null
  if (!sweepRef?.stimulusName) {
    await clearStimulusViewer(widget, nwb.recording.path, display)
    return
  }
  const sharedViewport = preserveViewport
    ? (viewer.value?.getViewport() ?? widget.getViewport())
    : null
  const traceSource = new SanPyPackageSignalSource(nwb, sweep.value, 'none', 'stimulus')
  await setViewerSource(
    widget,
    traceSource,
    sharedViewport ? { initialViewport: sharedViewport } : undefined,
  )
}

async function updateViewer(preserveViewport = false, signal?: AbortSignal): Promise<void> {
  throwIfAborted(signal)
  if (!packageNwb.value && (!source.value || !recording.value || !recordingPath.value)) return
  await nextTick()
  throwIfAborted(signal)
  const widget = viewer.value
  if (!widget) return
  const previousViewport = preserveViewport ? widget.getViewport() : null
  if (!rightAxisChoices.value.some(({ value }) => value === rightAxisSignal.value)) {
    rightAxisSignal.value = rightAxisChoices.value[0]!.value
  }
  if (packageNwb.value) {
    await Promise.all([
      setPrimaryViewerSource(widget, preserveViewport),
      setStimulusViewerSource(preserveViewport),
    ])
    throwIfAborted(signal)
    return
  }
  const selection = { sweep: sweep.value, channel: channel.value }
  const derivative =
    source.value && recording.value && recordingPath.value && channel.value === recording.value.analysis_channel
      ? new SanPyDerivativeSignalSource(source.value, recordingPath.value, recording.value, selection)
      : null
  const derivativeWidget = derivativeViewer.value
  await Promise.all([
    setPrimaryViewerSource(widget, preserveViewport),
    derivative && derivativeWidget
      ? setViewerSource(derivativeWidget, derivative, previousViewport ? { initialViewport: previousViewport } : undefined)
      : undefined,
  ])
}

function scatterSeries() {
  if (packageNwb.value) {
    return overlaySeries(peaks.value, overlayDefinitions.value, sweep.value, ['#00e5ff', '#f472b6', '#fbbf24', '#34d399'])
  }
  return channel.value === recording.value?.analysis_channel
    ? overlaySeries(peaks.value, overlayDefinitions.value, sweep.value, ['#00e5ff', '#f472b6', '#fbbf24', '#34d399'])
    : []
}

function defaultOverlayPointId(resultId: string | null): string | null {
  const overlay = overlayDefinitions.value[0]
  return resultId && overlay ? `${resultId}:${overlay.id}` : null
}

function selectPeak(id: string | null, options?: { syncNicePool?: boolean }): void {
  const syncNicePool = options?.syncNicePool !== false
  // Zarr: only push peak → NicePool for main-GUI origins (e.g. overlay click).
  pushSelectedPeakToNicePool.value = shouldPushSelectionToNicePool(syncNicePool ? 'main-gui' : 'nicepool')
    && !packageSource.value
  selectedPeakId.value = resultIdFromOverlay(id)
  const pointId = id?.includes(':') ? id : defaultOverlayPointId(id)
  if (viewer.value) viewer.value.setOverlays({ scatterSeries: scatterSeries(), selectedPointId: pointId })
  if (packageSource.value && syncNicePool) {
    syncNicePoolFromMainGui(selectedPeakId.value ? 'spike' : 'sweep')
  }
}

function configureViewer(widget: ViewerApi | null): void {
  if (!widget) return
  widget.setTheme(theme.value)
  widget.setLegendVisible(false)
  widget.setHoverVisible(false)
  widget.setGridVisible('x', false)
}

watch(viewer, async (widget) => {
  configureViewer(widget)
  if (widget && packageNwb.value && !viewerLoadController) await reloadPackageOrZarrViewer(false)
})
watch(stimulusViewer, async (widget) => {
  configureViewer(widget)
  if (widget && packageNwb.value && showStimulus.value && !viewerLoadController) {
    if (showAllSweeps.value) await reloadPackageOrZarrViewer(true)
    else await setStimulusViewerSource(false)
  }
})
watch(derivativeViewer, configureViewer)
watch(theme, async (value) => {
  await nextTick()
  viewer.value?.setTheme(value)
  stimulusViewer.value?.setTheme(value)
  derivativeViewer.value?.setTheme(value)
})

function closeMetadataPanels(): void {
  experimentalMetadataOpen.value = false
  fileMetadataOpen.value = false
  detectionParametersOpen.value = false
}
function toggleExperimentalMetadata(): void {
  const open = !experimentalMetadataOpen.value
  closeMetadataPanels()
  experimentalMetadataOpen.value = open
  if (open) appInformationOpen.value = false
}
function toggleFileMetadata(): void {
  const open = !fileMetadataOpen.value
  closeMetadataPanels()
  fileMetadataOpen.value = open
  if (open) appInformationOpen.value = false
}
function toggleDetectionParameters(): void {
  const open = !detectionParametersOpen.value
  closeMetadataPanels()
  detectionParametersOpen.value = open
  if (open) appInformationOpen.value = false
}
function toggleAppInformation(): void {
  appInformationOpen.value = !appInformationOpen.value
  if (appInformationOpen.value) closeMetadataPanels()
}
function resizeNicePool(requested: number): void {
  nicePoolWidth.value = Math.min(NICEPOOL_MAX_WIDTH, Math.max(NICEPOOL_MIN_WIDTH, requested))
}
function toggleNicePool(): void {
  nicePoolOpen.value = !nicePoolOpen.value
  if (nicePoolOpen.value && nicePoolWidth.value < NICEPOOL_CLOSE_WIDTH) nicePoolWidth.value = NICEPOOL_DEFAULT_WIDTH
}
function finishNicePoolResize(): void {
  nicePoolDrag = null
  nicePoolResizing.value = false
  if (nicePoolWidth.value < NICEPOOL_CLOSE_WIDTH) {
    nicePoolOpen.value = false
    nicePoolWidth.value = NICEPOOL_DEFAULT_WIDTH
  }
}
function nicePoolPointerDown(event: PointerEvent): void {
  nicePoolDrag = { pointerId: event.pointerId, startX: event.clientX, startWidth: nicePoolWidth.value }
  nicePoolResizing.value = true
  ;(event.currentTarget as HTMLElement).setPointerCapture(event.pointerId)
}
function nicePoolPointerMove(event: PointerEvent): void {
  if (nicePoolDrag?.pointerId === event.pointerId) {
    resizeNicePool(nicePoolDrag.startWidth - (event.clientX - nicePoolDrag.startX))
  }
}
function nicePoolPointerUp(event: PointerEvent): void {
  if (nicePoolDrag?.pointerId === event.pointerId) finishNicePoolResize()
}
function nicePoolKeyDown(event: KeyboardEvent): void {
  if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
  event.preventDefault()
  const step = event.shiftKey ? 40 : 10
  if (event.key === 'ArrowLeft') resizeNicePool(nicePoolWidth.value + step)
  else if (event.key === 'ArrowRight') resizeNicePool(nicePoolWidth.value - step)
  else if (event.key === 'Home') resizeNicePool(NICEPOOL_MIN_WIDTH)
  else resizeNicePool(NICEPOOL_MAX_WIDTH)
  if (nicePoolWidth.value < NICEPOOL_CLOSE_WIDTH) finishNicePoolResize()
}
async function changeRightAxis(event: Event): Promise<void> {
  if (showAllSweeps.value && packageNwb.value) return
  rightAxisSignal.value = (event.target as HTMLSelectElement).value as RightAxisSignal
  const widget = viewer.value
  if (!widget) return
  if (!packageNwb.value && (!source.value || !recording.value || !recordingPath.value)) return
  await reloadPackageOrZarrViewer(true)
  if (rightAxisSignal.value !== 'none') widget.setAxisRange('right', 'auto')
}
async function perform(action: () => Promise<void>): Promise<void> {
  const generation = ++performGeneration
  loading.value = true
  error.value = null
  try {
    await action()
  } catch (reason) {
    if (generation === performGeneration && !isAbortError(reason)) {
      error.value = reason instanceof Error ? reason.message : String(reason)
    }
  } finally {
    if (generation === performGeneration) {
      loading.value = false
      loadingDetail.value = null
    }
  }
}
const nwbMegabytes = new Intl.NumberFormat(undefined, {
  minimumFractionDigits: 1,
  maximumFractionDigits: 1,
})

const footerStatus = computed(() => {
  if (error.value) return `Error: ${error.value}`
  if (packageNwbError.value) return `NWB error: ${packageNwbError.value}`
  if (loading.value) return loadingDetail.value ?? 'Loading…'

  const download = nwbDownload.value
  switch (download?.state) {
    case 'downloading':
      return `Downloading NWB ${nwbMegabytes.format(download.done / 1_000_000)} / ${nwbMegabytes.format(download.total / 1_000_000)} MB`
    case 'saving':
      return 'NWB downloaded · Saving to browser cache…'
    case 'cached':
      return `Ready · NWB '${packageFileLabel()}' cached`
    case 'cache-failed':
      return 'Ready · NWB could not be saved to browser cache'
    case 'download-failed':
      return `NWB background download failed: ${download.error}`
    default:
      return collectionOpen.value ? 'Ready' : 'No collection open'
  }
})

/** 0–100 while background NWB fill runs; otherwise null (no bar). */
const nwbDownloadPercent = computed(() => {
  if (loading.value || error.value || packageNwbError.value) return null
  const download = nwbDownload.value
  if (download?.state !== 'downloading' || download.total <= 0) return null
  return Math.min(100, Math.round((100 * download.done) / download.total))
})

</script>

<template>
  <div
    :class="[
      'app-shell',
      `app--${theme}`,
      {
        'nicepool-open': nicePoolOpen,
        'nicepool-resizing': nicePoolResizing,
        'left-panel-open':
          appInformationOpen || experimentalMetadataOpen || fileMetadataOpen || detectionParametersOpen,
      },
    ]"
    :style="{ '--nicepool-open-width': `${nicePoolWidth}px` }"
  >
    <header class="toolbar">
      <h1>SanPy Web</h1>
      <form class="dandiset-form" @submit.prevent="openRemoteDandiset">
        <button :disabled="loading || !dandisetInput.trim()">Open Dandiset</button>
        <input v-model="dandisetInput" placeholder="001261 or DANDI URL" aria-label="Dandiset ID or URL" />
      </form>
      <select
        v-model="selectedSampleId"
        :disabled="loading"
        aria-label="Open sample dataset"
        @change="openSelectedSample"
      >
        <option disabled value="">Samples…</option>
        <option v-for="sample in SAMPLE_OPEN_OPTIONS" :key="sample.id" :value="sample.id">
          {{ sample.label }}
        </option>
      </select>
      <button :disabled="loading || !directoryPickerSupported()" @click="openFolder">Open Local</button>
      <div class="loaded-dandiset-url">
        <a v-if="loadedDandisetUrl" :href="loadedDandisetUrl" :title="loadedDandisetUrl"
          target="_blank" rel="noopener noreferrer" :aria-label="`Loaded Dandiset URL: ${loadedDandisetUrl}`">
          {{ loadedDandisetUrl }}
        </a>
      </div>
      <label class="theme-switch">
        <Sun class="theme-switch__icon" :class="{ active: !darkTheme }" :size="16" aria-hidden="true" />
        <input v-model="darkTheme" type="checkbox" role="switch" aria-label="Use dark theme" />
        <span class="theme-switch__track" aria-hidden="true"><span /></span>
        <Moon class="theme-switch__icon" :class="{ active: darkTheme }" :size="16" aria-hidden="true" />
      </label>
      <a
        class="icon-button"
        href="https://mapmanager.github.io/sanpy-web/docs/"
        target="_blank"
        rel="noreferrer"
        aria-label="Open the SanPy Web documentation"
        title="Documentation"
      >
        <BookOpen :size="19" aria-hidden="true" />
      </a>
    </header>
    <AppToolbar
      :nice-pool-open="nicePoolOpen"
      :experimental-metadata-open="experimentalMetadataOpen"
      :file-metadata-open="fileMetadataOpen"
      :detection-parameters-open="detectionParametersOpen"
      :app-information-open="appInformationOpen"
      :disabled="!detailOpen"
      :nice-pool-disabled="Boolean(dandiset) || !(packageSource || detailOpen)"
      :detection-parameters-disabled="Boolean(dandiset)"
      @toggle-nice-pool="toggleNicePool"
      @toggle-experimental-metadata="toggleExperimentalMetadata"
      @toggle-file-metadata="toggleFileMetadata"
      @toggle-detection-parameters="toggleDetectionParameters"
      @toggle-app-information="toggleAppInformation"
    />
    <AppInformationPanel v-if="appInformationOpen" @close="appInformationOpen = false" />
    <JsonValuesPanel
      v-if="experimentalMetadataOpen && detailOpen"
      title="Experimental metadata"
      :values="experimentalMetadata"
      :definitions="experimentalMetadataDefinitions"
      :recording-name="panelRecordingName"
      @close="experimentalMetadataOpen = false"
    />
    <JsonValuesPanel
      v-if="fileMetadataOpen && detailOpen"
      title="File metadata"
      :values="fileMetadata"
      :definitions="fileMetadataDefinitions"
      :recording-name="panelRecordingName"
      @close="fileMetadataOpen = false"
    />
    <JsonValuesPanel
      v-if="detectionParametersOpen && detailOpen"
      :title="packageSource ? 'Spike parameters' : 'Detection parameters'"
      :values="detectionParameters"
      :definitions="detectionParameterDefinitions"
      :recording-name="panelRecordingName"
      @close="detectionParametersOpen = false"
    />
    <main class="app-main">
      <p v-if="error" class="error" role="alert">{{ error }}</p>
      <template v-if="source">
        <ResizableSection label="Resize collection table" :initial-height="160" :maximum-height="600">
          <section class="collection">
            <CollectionTable :members="source.collection.members" :selected-id="selectedId" @select="selectRecording" />
          </section>
        </ResizableSection>
        <section v-if="recording" class="recording">
          <header class="recording-header">
            <div><h2>{{ recording.name }}</h2></div>
            <div class="sweep-control">
              <span>Sweep</span>
              <button
                type="button"
                class="sweep-step"
                :disabled="sweepNumber <= 1"
                aria-label="Previous sweep"
                title="Previous sweep"
                @click="selectSweep(sweepNumber - 1)"
              >
                &lt;
              </button>
              <input
                v-model.number="sweepNumber"
                type="number"
                min="1"
                :max="recording.dimensions.sweeps"
                step="1"
                aria-label="Sweep"
                @change="selectSweep(sweepNumber)"
              />
              <button
                type="button"
                class="sweep-step"
                :disabled="sweepNumber >= recording.dimensions.sweeps"
                aria-label="Next sweep"
                title="Next sweep"
                @click="selectSweep(sweepNumber + 1)"
              >
                &gt;
              </button>
            </div>
            <label>
              Channel
              <select v-model.number="channel" @change="updateViewer()">
                <option v-for="item in recording.channels" :key="item.index" :value="item.index">
                  {{ item.index + 1 }} — {{ item.name }}
                </option>
              </select>
            </label>
          </header>
          <ResizableSection label="Resize recorded signal" :initial-height="180" :maximum-height="900">
            <SignalViewerWidget
              ref="viewer"
              class="signal-viewer"
              @overlay-select="selectPeak"
              @view-change="mirrorViewport(derivativeViewer, $event)"
            >
              <template #options>
                <fieldset>
                  <legend>Right axis</legend>
                  <label>
                    <span class="option-label">Signal</span>
                    <select :value="rightAxisSignal" @change="changeRightAxis">
                      <option v-for="choice in rightAxisChoices" :key="choice.value" :value="choice.value">
                        {{ choice.label }}
                      </option>
                    </select>
                  </label>
                </fieldset>
              </template>
            </SignalViewerWidget>
          </ResizableSection>
          <template v-if="channel === recording.analysis_channel">
            <div class="plot-title">Signal derivative</div>
            <SignalViewerWidget
              ref="derivativeViewer"
              class="derivative-viewer"
              @view-change="mirrorViewport(viewer, $event)"
            />
          </template>
        </section>
      </template>
      <template v-else-if="packageSource || dandiset">
        <ResizableSection label="Resize catalog table" :initial-height="220" :maximum-height="600">
          <section class="collection">
            <h2 v-if="dandiset">Dandiset {{ dandiset.id }} · {{ dandiset.version }}</h2>
            <PackageCatalogTable
              :rows="packageSource?.catalogRows ?? dandiset?.catalogRows ?? []"
              :columns="packageSource?.catalogColumns ?? dandisetColumns"
              :selectable="dandiset ? dandiRowSelectable : undefined"
              :selected-stem="selectedStem"
              :loaded-stems="loadedPackageStems"
              @select="selectPackageFile"
            />
          </section>
        </ResizableSection>
        <section v-if="packageFile || packageNwb || packageNwbError" class="recording">
          <header v-if="packageNwb" class="recording-header">
            <div class="sweep-control">
              <span>Sweep</span>
              <button
                type="button"
                class="sweep-step"
                :disabled="!canPackageSweepPrev"
                aria-label="Previous sweep"
                title="Previous sweep"
                @click="stepPackageSweep(-1)"
              >
                &lt;
              </button>
              <input
                v-model.number="sweepNumber"
                type="number"
                min="1"
                :max="packageSweepCount"
                step="1"
                aria-label="Sweep"
                @change="selectSweep(sweepNumber)"
              />
              <button
                type="button"
                class="sweep-step"
                :disabled="!canPackageSweepNext"
                aria-label="Next sweep"
                title="Next sweep"
                @click="stepPackageSweep(1)"
              >
                &gt;
              </button>
              <label class="all-sweeps-toggle">
                <span>Mode</span>
                <select
                  :value="selectedClampMode ?? ''"
                  :disabled="packageClampModes.length <= 1"
                  aria-label="Recording mode"
                  @change="changeClampMode"
                >
                  <option v-for="mode in packageClampModes" :key="mode" :value="mode">
                    {{ clampModeLabel(mode) }}
                  </option>
                </select>
              </label>
              <label class="all-sweeps-toggle" :title="packageAllSweepsTitle">
                <input
                  type="checkbox"
                  :checked="showAllSweeps"
                  :disabled="!packageAllSweepsCompatible"
                  @change="toggleAllSweeps"
                />
                All Sweeps
              </label>
              <label class="all-sweeps-toggle">
                <input
                  type="checkbox"
                  :checked="showStimulus"
                  :disabled="!showStimulus && !selectedSweepHasStimulus"
                  :title="!selectedSweepHasStimulus ? 'This sweep has no stimulus series.' : undefined"
                  @change="toggleStimulus"
                />
                Stimulus
              </label>
              <label class="all-sweeps-toggle">
                <input v-model="holdXAxis" type="checkbox" />
                Hold X
              </label>
              <a
                v-if="packageSweepNeurosiftUrl || packageFileNeurosiftUrl"
                class="all-sweeps-toggle neurosift-sweep-link"
                :href="packageSweepNeurosiftUrl ?? packageFileNeurosiftUrl!"
                target="_blank"
                rel="noopener noreferrer"
                :title="packageSweepNeurosiftUrl ? 'Open current sweep in Neurosift' : 'Open file in Neurosift'"
                :aria-label="packageSweepNeurosiftUrl ? 'Open current sweep in Neurosift' : 'Open file in Neurosift'"
              >
                <ExternalLink :size="14" aria-hidden="true" />
                Neurosift
              </a>
            </div>
          </header>
          <p v-if="packageFile && !packageFile.hasAnalysis" class="empty">No ipfx analysis for this mirrored file.</p>
          <template v-if="packageNwb">
            <ResizableSection label="Resize recorded signal" :initial-height="220" :maximum-height="900">
              <SignalViewerWidget
                ref="viewer"
                class="signal-viewer"
                @overlay-select="selectPeak"
                @view-change="mirrorViewport(stimulusViewer, $event)"
              >
                <template #options>
                  <fieldset>
                    <legend>Right axis</legend>
                    <label>
                      <span class="option-label">Signal</span>
                      <select
                        :value="rightAxisSignal"
                        :disabled="showAllSweeps"
                        @change="changeRightAxis"
                      >
                        <option v-for="choice in rightAxisChoices" :key="choice.value" :value="choice.value">
                          {{ choice.label }}
                        </option>
                      </select>
                    </label>
                    <p v-if="showAllSweeps" class="option-label">Hidden while All Sweeps is on.</p>
                  </fieldset>
                </template>
              </SignalViewerWidget>
            </ResizableSection>
            <ResizableSection
              v-if="showStimulus"
              label="Resize stimulus signal"
              :initial-height="160"
              :maximum-height="900"
            >
              <SignalViewerWidget
                ref="stimulusViewer"
                class="signal-viewer"
                @view-change="mirrorViewport(viewer, $event)"
              />
            </ResizableSection>
          </template>
          <div v-else-if="packageNwbError" class="empty" role="alert">
            <p v-if="dandiset">Could not display this NWB. Dandiset viewing currently supports whole-cell current- and voltage-clamp sweeps with fixed-rate sampling.</p>
            <p>{{ packageNwbError }}</p>
          </div>
        </section>
      </template>
      <section v-else class="welcome">
        <h2>Open a recording collection</h2>
        <p>Enter a public DANDI ID or URL, or choose the local folder that contains your <code>sanpy/</code> package.</p>
      </section>
    </main>
    <div
      v-if="nicePoolOpen"
      class="resize-handle resize-handle--vertical resize-handle--nicepool"
      role="separator"
      tabindex="0"
      aria-orientation="vertical"
      aria-label="Resize NicePool"
      :aria-valuemin="NICEPOOL_MIN_WIDTH"
      :aria-valuemax="NICEPOOL_MAX_WIDTH"
      :aria-valuenow="Math.round(nicePoolWidth)"
      @pointerdown="nicePoolPointerDown"
      @pointermove="nicePoolPointerMove"
      @pointerup="nicePoolPointerUp"
      @pointercancel="nicePoolPointerUp"
      @keydown="nicePoolKeyDown"
    >
      <span aria-hidden="true" />
    </div>
    <ResultsPanel
      v-if="nicePoolOpen && collectionOpen && !dandiset"
      :rows="resultsRows"
      :definitions="analysisResultDefinitions"
      :selected-peak-id="selectedPeakId"
      :theme="theme"
      :title="resultsTitle"
      :column-schema="activePackageTable?.columns"
      :dataset-config="activePackageTable?.dataset"
      :nice-pool-presets="activePackageTable?.presets"
      :table-options="packageSource ? packageNicePoolTableOptions : null"
      :selected-table-id="packageSource ? packageNicePoolTableId : null"
      :package-selection="packageNicePoolSelection"
      :push-package-selection="pushPackageSelectionToNicePool"
      :package-selection-stem="selectedStem"
      :push-selected-peak="pushSelectedPeakToNicePool"
      @select="onResultsSelect"
      @select-table="selectPackageNicePoolTable"
    />
    <footer class="app-footer">
      <span>{{ panelRecordingName === 'Recording' && !detailOpen ? 'No recording' : panelRecordingName }}</span>
      <span>Sweep {{ recording || packageNwb ? sweepNumber : '—' }}</span>
      <span v-if="!dandiset">Peaks {{ peaks.length }}</span>
      <span class="app-footer__status" :class="{ error: error }">
        <span class="app-footer__status-text">{{ footerStatus }}</span>
        <span
          v-if="nwbDownloadPercent != null"
          class="app-footer__download-bar"
          role="progressbar"
          :aria-valuenow="nwbDownloadPercent"
          aria-valuemin="0"
          aria-valuemax="100"
        >
          <span class="app-footer__download-bar-fill" :style="{ width: `${nwbDownloadPercent}%` }" />
        </span>
      </span>
    </footer>
  </div>
</template>

<style scoped>
.toolbar h1 { margin-right: 0; white-space: nowrap; }
.toolbar > button { white-space: nowrap; }
.loaded-dandiset-url { flex: 1; min-width: 0; font-size: var(--font-small); }
.loaded-dandiset-url a { display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: inherit; }
.dandiset-form input { width: min(18vw, 210px); min-width: 0; }
.dandiset-form button { white-space: nowrap; }
:deep(tr.disabled) {
  opacity: 0.55;
  cursor: default;
}
</style>
