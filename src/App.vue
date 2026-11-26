<script setup lang="ts">
import { BookOpen, Moon, Sun } from '@lucide/vue'
import { computed, nextTick, ref, shallowRef, watch } from 'vue'
import { SignalViewerWidget, type SignalOverlays, type SignalSource, type SignalSourceInstallOptions, type SignalViewport } from '@mapmanager/signal-viewer'
import type { NicePoolRow } from '@mapmanager/nicepool'
import CollectionTable from './components/CollectionTable.vue'
import PackageCatalogTable from './components/PackageCatalogTable.vue'
import AppToolbar from './components/AppToolbar.vue'
import AppInformationPanel from './components/AppInformationPanel.vue'
import JsonValuesPanel from './components/JsonValuesPanel.vue'
import ResizableSection from './components/ResizableSection.vue'
import ResultsPanel from './components/ResultsPanel.vue'
import { SanPyDerivativeSignalSource, SanPyZarrSignalSource, type RightAxisSignal } from './data/sanPyZarrSignalSource'
import { PackageNwbFile, resolvePackageNwbUrl } from './data/sanPyPackageNwb'
import { SanPyPackageSignalSource } from './data/sanPyPackageSignalSource'
import { loadSanPyTable, nicePoolRows, type AnalysisRow } from './data/sanPyTable'
import { createDirectoryFetch, directoryPickerSupported, pickTraceCollection } from './data/resourceFetch'
import { loadSampleCatalog, type SanPySample } from './data/sampleCatalog'
import { openSanPyRoot } from './data/collectionEntry'
import {
  catalogHasAnalysis,
  loadSanPyPackageFile,
} from './data/sanPyPackageLoader'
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
  resize(): void
  setOverlays(value: SignalOverlays): void
  setTheme(theme: 'dark' | 'light'): void
  setLegendVisible(visible: boolean): void
  setAxisRange(axis: 'right', range: 'auto'): void
  setViewport(viewport: SignalViewport): Promise<void>
  getViewport(): SignalViewport | null
}

const url = ref(new URLSearchParams(location.search).get('collection') ?? '')
const samples = ref<SanPySample[]>([])
const catalogError = ref<string | null>(null)
const source = ref<LoadedSanPyCollection | null>(null)
const packageSource = ref<LoadedSanPyPackage | null>(null)
const packageFile = ref<LoadedSanPyPackageFile | null>(null)
const packageNwb = shallowRef<PackageNwbFile | null>(null)
type PackageNicePoolTableId = 'all_spikes' | 'file_summary'
const packageNicePoolTableId = ref<PackageNicePoolTableId>('all_spikes')
const packageNicePoolTableOptions = [
  { id: 'all_spikes' as const, label: 'All spikes' },
  { id: 'file_summary' as const, label: 'File summary' },
]
const recording = ref<SanPyRecording | null>(null)
const selectedId = ref<string | null>(null)
const selectedStem = ref<string | null>(null)
const sweep = ref(0)
const channel = ref(0)
const recordingPath = ref<string | null>(null)
const peaks = ref<AnalysisRow[]>([])
const overlayDefinitions = ref<TraceOverlayDefinition[]>([])
const selectedPeakId = ref<string | null>(null)
const loading = ref(false)
const error = ref<string | null>(null)
const darkTheme = ref(true)
const theme = computed<'dark' | 'light'>(() => (darkTheme.value ? 'dark' : 'light'))
const viewer = ref<ViewerApi | null>(null)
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
const rightAxisSignal = ref<RightAxisSignal>('command')
let recordingLoadController: AbortController | null = null
let performGeneration = 0
const mirrorViewport = createViewportMirror()
const collectionOpen = computed(() => Boolean(source.value || packageSource.value))
const detailOpen = computed(() => Boolean(recording.value || packageFile.value))
const panelRecordingName = computed(
  () => recording.value?.name ?? packageFile.value?.fileName ?? 'Recording',
)
const packageSweepCount = computed(() => packageNwb.value?.recording.sweeps.length ?? 0)
const niceRows = computed<NicePoolRow[]>(() => nicePoolRows(peaks.value))
const activePackageTable = computed<LoadedSanPyPackageTable | null>(() => {
  if (!packageSource.value) return null
  return packageNicePoolTableId.value === 'file_summary'
    ? packageSource.value.fileSummary
    : packageSource.value.allSpikes
})
const resultsRows = computed<NicePoolRow[]>(() => {
  if (activePackageTable.value) return activePackageTable.value.rows as NicePoolRow[]
  return niceRows.value
})
const resultsTitle = computed(() => {
  if (!packageSource.value) return 'Analysis results'
  return packageNicePoolTableId.value === 'file_summary' ? 'File summary' : 'All spikes'
})
const rightAxisChoices = computed(() => {
  const choices: Array<{ value: RightAxisSignal; label: string }> = []
  if (packageNwb.value) {
    const hasCommand = packageNwb.value.recording.sweeps.some((item) => item.stimulusName)
    if (hasCommand) {
      choices.push({
        value: 'command',
        label: packageNwb.value.recording.commandLabel,
      })
    }
    if (!choices.length) choices.push({ value: 'none', label: 'None' })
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

async function selectSweep(value: number): Promise<void> {
  sweepNumber.value = value
  await updateViewer(true)
}

function closePackageNwb(): void {
  packageNwb.value?.close()
  packageNwb.value = null
}

function clearDetailState(): void {
  selectedId.value = null
  selectedStem.value = null
  recording.value = null
  recordingPath.value = null
  packageFile.value = null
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
  selectedPeakId.value = null
}

async function openZarrCollection(next: LoadedSanPyCollection): Promise<void> {
  packageSource.value = null
  packageFile.value = null
  source.value = next
  clearDetailState()
  const first = next.collection.members[0]
  if (first) await selectRecording(first.id)
}

async function openPackageCollection(next: LoadedSanPyPackage): Promise<void> {
  source.value = null
  recording.value = null
  recordingPath.value = null
  packageSource.value = next
  packageNicePoolTableId.value = 'all_spikes'
  clearDetailState()
  const firstAnalyzed = next.catalogRows.find((row) => catalogHasAnalysis(row))
  const stem = typeof firstAnalyzed?.stem === 'string' ? firstAnalyzed.stem : null
  if (stem) await selectPackageFile(stem)
}

function selectPackageNicePoolTable(id: string): void {
  if (id === 'all_spikes' || id === 'file_summary') packageNicePoolTableId.value = id
}

async function openRoot(
  root: string | URL,
  resourceFetch?: Parameters<typeof openSanPyRoot>[1],
): Promise<void> {
  const opened = await openSanPyRoot(root, resourceFetch)
  if (opened.kind === 'zarr') await openZarrCollection(opened.loaded)
  else await openPackageCollection(opened.loaded)
}

async function openUrl(): Promise<void> {
  if (!url.value.trim()) return
  await perform(async () => {
    await openRoot(url.value)
    const href = source.value?.root.href ?? packageSource.value?.root.href
    if (href) history.replaceState(null, '', `?collection=${encodeURIComponent(href)}`)
  })
}

async function openSample(event: Event): Promise<void> {
  url.value = (event.target as HTMLSelectElement).value
  await openUrl()
}

async function openFolder(): Promise<void> {
  await perform(async () => {
    const handle = await pickTraceCollection()
    const root = new URL(`https://local.sanpy/${encodeURIComponent(handle.name)}/`)
    await openRoot(root, createDirectoryFetch(handle, root))
    history.replaceState(null, '', location.pathname)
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
    await updateViewer()
  })
  if (recordingLoadController === controller) recordingLoadController = null
}

async function selectPackageFile(stem: string): Promise<void> {
  const collection = packageSource.value
  if (!collection) return
  recordingLoadController?.abort()
  const controller = new AbortController()
  recordingLoadController = controller
  await perform(async () => {
    const row = collection.catalogRows.find((item) => item.stem === stem)
    if (!row) throw new Error(`Unknown catalog stem ${stem}`)
    const next = await loadSanPyPackageFile(collection, row, controller.signal)
    if (controller.signal.aborted) return
    closePackageNwb()
    let nextNwb: PackageNwbFile | null = null
    if (next.rawNwbRelpath) {
      const nwbUrl = resolvePackageNwbUrl(collection.root, next.rawNwbRelpath)
      nextNwb = await PackageNwbFile.open(nwbUrl, collection.fetch, controller.signal)
      if (controller.signal.aborted) {
        nextNwb.close()
        return
      }
    }
    packageFile.value = next
    packageNwb.value = nextNwb
    selectedStem.value = stem
    selectedPeakId.value = null
    peaks.value = next.spikes
    experimentalMetadata.value = next.experimentalMetadata
    experimentalMetadataDefinitions.value = next.experimentalMetadataDefinitions
    fileMetadata.value = next.fileMetadata
    fileMetadataDefinitions.value = next.fileMetadataDefinitions
    detectionParameters.value = next.spikeParams
    detectionParameterDefinitions.value = next.spikeParamsDefinitions
    analysisResultDefinitions.value = {}
    overlayDefinitions.value = collection.traceOverlays
    sweep.value = 0
    channel.value = 0
    rightAxisSignal.value = 'command'
    await updateViewer()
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

async function updateViewer(preserveViewport = false): Promise<void> {
  if (!packageNwb.value && (!source.value || !recording.value || !recordingPath.value)) return
  await nextTick()
  const widget = viewer.value
  if (!widget) return
  const previousViewport = preserveViewport ? widget.getViewport() : null
  if (!rightAxisChoices.value.some(({ value }) => value === rightAxisSignal.value)) {
    rightAxisSignal.value = rightAxisChoices.value[0]!.value
  }
  if (packageNwb.value) {
    await setPrimaryViewerSource(widget, preserveViewport)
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

function selectPeak(id: string | null): void {
  selectedPeakId.value = resultIdFromOverlay(id)
  const pointId = id?.includes(':') ? id : defaultOverlayPointId(id)
  if (viewer.value) viewer.value.setOverlays({ scatterSeries: scatterSeries(), selectedPointId: pointId })
}

function configureViewer(widget: ViewerApi | null): void {
  if (widget) {
    widget.setTheme(theme.value)
    widget.setLegendVisible(false)
  }
}

watch(viewer, async (widget) => {
  configureViewer(widget)
  if (widget && packageNwb.value) await updateViewer()
})
watch(derivativeViewer, configureViewer)
watch(theme, async (value) => {
  await nextTick()
  viewer.value?.setTheme(value)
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
  rightAxisSignal.value = (event.target as HTMLSelectElement).value as RightAxisSignal
  const widget = viewer.value
  if (!widget) return
  if (!packageNwb.value && (!source.value || !recording.value || !recordingPath.value)) return
  await setPrimaryViewerSource(widget, true)
  if (rightAxisSignal.value !== 'none') widget.setAxisRange('right', 'auto')
}
async function perform(action: () => Promise<void>): Promise<void> {
  const generation = ++performGeneration
  loading.value = true
  error.value = null
  try {
    await action()
  } catch (reason) {
    if (generation === performGeneration && !(reason instanceof DOMException && reason.name === 'AbortError')) {
      error.value = reason instanceof Error ? reason.message : String(reason)
    }
  } finally {
    if (generation === performGeneration) loading.value = false
  }
}
const footerStatus = computed(() =>
  error.value
    ? `Error: ${error.value}`
    : loading.value
      ? 'Loading…'
      : collectionOpen.value
        ? 'Ready'
        : 'No collection open',
)
async function initialize(): Promise<void> {
  const explicitCollection = Boolean(url.value)
  if (explicitCollection) void openUrl()
  try {
    samples.value = await loadSampleCatalog()
  } catch (reason) {
    catalogError.value = reason instanceof Error ? reason.message : String(reason)
  }
  if (!explicitCollection && samples.value[0]) {
    url.value = samples.value[0].url
    await openUrl()
  }
}
void initialize()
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
      <label v-if="samples.length" class="sample-picker">
        Sample
        <select
          :value="samples.some((sample) => sample.url === url) ? url : ''"
          :disabled="loading"
          @change="openSample"
        >
          <option value="" disabled>Choose a sample…</option>
          <option v-for="sample in samples" :key="sample.url" :value="sample.url">{{ sample.name }}</option>
        </select>
      </label>
      <form @submit.prevent="openUrl">
        <input v-model="url" type="url" placeholder="https://…/sample.sanpy/" aria-label="Trace collection URL" />
        <button :disabled="loading || !url">Open URL</button>
      </form>
      <button :disabled="loading || !directoryPickerSupported()" @click="openFolder">Open local folder</button>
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
      :nice-pool-disabled="!(packageSource || detailOpen)"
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
      <p v-else-if="catalogError && !collectionOpen" class="catalog-warning" role="status">
        Sample catalog unavailable. You can still open a URL or local folder.
      </p>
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
          <div class="plot-title">Recorded signal</div>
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
      <template v-else-if="packageSource">
        <ResizableSection label="Resize catalog table" :initial-height="220" :maximum-height="600">
          <section class="collection">
            <PackageCatalogTable
              :rows="packageSource.catalogRows"
              :columns="packageSource.catalogColumns"
              :selected-stem="selectedStem"
              @select="selectPackageFile"
            />
          </section>
        </ResizableSection>
        <section v-if="packageFile" class="recording">
          <header class="recording-header">
            <div>
              <h2>{{ packageFile.fileName }}</h2>
              <p class="package-meta">
                {{ packageSource.collection.producer.name }} · format
                {{ packageSource.collection.format }} v{{ packageSource.collection.version }}
              </p>
            </div>
            <div v-if="packageNwb" class="sweep-control">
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
                :max="packageSweepCount"
                step="1"
                aria-label="Sweep"
                @change="selectSweep(sweepNumber)"
              />
              <button
                type="button"
                class="sweep-step"
                :disabled="sweepNumber >= packageSweepCount"
                aria-label="Next sweep"
                title="Next sweep"
                @click="selectSweep(sweepNumber + 1)"
              >
                &gt;
              </button>
            </div>
          </header>
          <p v-if="!packageFile.hasAnalysis" class="empty">No ipfx analysis for this mirrored file.</p>
          <template v-if="packageNwb">
            <div class="plot-title">Recorded signal</div>
            <ResizableSection label="Resize recorded signal" :initial-height="220" :maximum-height="900">
              <SignalViewerWidget
                ref="viewer"
                class="signal-viewer"
                @overlay-select="selectPeak"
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
          </template>
          <p v-else-if="packageFile.rawNwbRelpath" class="empty">Could not open mirrored NWB for waveforms.</p>
        </section>
      </template>
      <section v-else class="welcome">
        <h2>Open a SanPy collection</h2>
        <p>
          Load a hosted SanPy Zarr (<code>format: sanpy-zarr</code>) or SanPy package
          (<code>format: sanpy-package</code>) URL, or choose a local folder that contains
          <code>collection.json</code>.
        </p>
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
      v-if="nicePoolOpen && collectionOpen"
      :rows="resultsRows"
      :definitions="analysisResultDefinitions"
      :selected-peak-id="selectedPeakId"
      :theme="theme"
      :title="resultsTitle"
      :column-schema="activePackageTable?.columns"
      :dataset-config="activePackageTable?.dataset"
      :nice-pool-state="activePackageTable?.nicePoolState"
      :nice-pool-presets="activePackageTable?.presets"
      :table-options="packageSource ? packageNicePoolTableOptions : null"
      :selected-table-id="packageSource ? packageNicePoolTableId : null"
      @select="selectPeak"
      @select-table="selectPackageNicePoolTable"
    />
    <footer class="app-footer">
      <span>{{ panelRecordingName === 'Recording' && !detailOpen ? 'No recording' : panelRecordingName }}</span>
      <span>Sweep {{ recording ? sweepNumber : '—' }}</span>
      <span>Channel {{ recording ? channel + 1 : '—' }}</span>
      <span>Peaks {{ peaks.length }}</span>
      <span class="app-footer__status" :class="{ error: error }">{{ footerStatus }}</span>
    </footer>
  </div>
</template>

<style scoped>
.package-meta {
  margin: 0.25rem 0 0;
  opacity: 0.75;
  font-size: 0.85rem;
}
:deep(tr.disabled) {
  opacity: 0.55;
  cursor: default;
}
</style>
