<script setup lang="ts">
import {
  NicePoolElement,
  createNicePoolState,
  registerNicePoolElement,
  type ColumnSchema,
  type DatasetInput,
  type NicePoolPreset,
  type NicePoolRow,
  type NicePoolSelection,
  type NicePoolTheme,
  type PlotState,
} from '@mapmanager/nicepool'
import { nextTick, ref, watch } from 'vue'
import { nicePoolDataset } from '../data/sanPyTable'
import { packageNicePoolDataset } from '../data/sanPyPackageLoader'
import {
  adaptPackageSelectionForActivePlot,
  stemFromNicePoolSelection,
} from '../data/sanPyPackageSelection'
import type { SanPyPackageDatasetConfig } from '../models/sanPyPackage'
import type { AnalysisResultDefinitions } from '../models/traceCollection'
registerNicePoolElement()
const props = defineProps<{
  rows: NicePoolRow[]
  definitions: AnalysisResultDefinitions
  selectedPeakId: string | null
  theme: NicePoolTheme
  /** When set, use packaged NicePool columns instead of Zarr analysis definitions. */
  columnSchema?: ColumnSchema[]
  datasetConfig?: SanPyPackageDatasetConfig | null
  /** Packaged NicePool presets (first preset = default open; empty for Zarr path). */
  nicePoolPresets?: NicePoolPreset[] | null
  title?: string
  /** Optional package table switcher from ``collection.nicepool_tables``. */
  tableOptions?: ReadonlyArray<{ id: string; label: string }> | null
  selectedTableId?: string | null
  /** Main-GUI → NicePool selection (package tables). */
  packageSelection?: NicePoolSelection | null
  /**
   * When true, write ``packageSelection`` into NicePool. Main-GUI sync sets this;
   * NicePool-originated App updates leave it false so multi-select is not collapsed.
   */
  pushPackageSelection?: boolean
  /**
   * Current catalog stem from the main GUI. Preferred for aggregate plots so
   * empty-sweep source selections still highlight the file group.
   */
  packageSelectionStem?: string | null
  /**
   * When true, write ``selectedPeakId`` into NicePool (Zarr path). Main-GUI peak
   * changes set this; NicePool-originated selects leave it false.
   */
  pushSelectedPeak?: boolean
}>()
const emit = defineEmits<{ select: [id: string]; selectTable: [id: string] }>()
const element = ref<NicePoolElement | null>(null)
const warning = ref('')
let controlsInitialized = false
/** Full re-init only when this changes (table switch), not on file/peak churn. */
let installedTableKey: string | null = null
let installedRows: NicePoolRow[] | null = null
const presetSpecifications: readonly { name: string; plots: readonly Partial<PlotState>[] }[] = [
  {
    name: 'FI Plots',
    plots: [
      { plotType: 'swarm', yColumn: 'spikeFreq_hz', groupColumn: 'epochLevel', showLegend: false, showPlotlyToolbar: false },
      { plotType: 'swarm', yColumn: 'thresholdVal', groupColumn: 'epochLevel', showLegend: false, showPlotlyToolbar: false },
    ],
  },
  {
    name: 'Timing overview',
    plots: [
      { plotType: 'scatter', xColumn: 'thresholdSec', yColumn: 'isi_ms' },
      { plotType: 'scatter', xColumn: 'thresholdSec', yColumn: 'spikeFreq_hz' },
    ],
  },
]

function isPackageTable(): boolean {
  return Boolean(props.columnSchema?.length && props.datasetConfig)
}

/** Identity of the NicePool table contract (not per-file / per-peak). */
function tableContractKey(): string {
  if (isPackageTable()) {
    return `package:${props.selectedTableId ?? 'default'}:${props.datasetConfig!.rowIdColumn}`
  }
  return 'zarr'
}

function buildPresets(dataset: DatasetInput): NicePoolPreset[] {
  const columns = new Set(dataset.rows.flatMap((row) => Object.keys(row)))
  const definedColumns = new Set(Object.keys(props.definitions))
  const missingMessages: string[] = []
  const presets = presetSpecifications.flatMap((specification) => {
    const required = [...new Set(specification.plots.flatMap((plot) => [plot.xColumn, plot.yColumn, plot.groupColumn].filter((column): column is string => Boolean(column))))]
    const missing = required.filter((column) => !columns.has(column) || !definedColumns.has(column))
    if (missing.length) {
      missingMessages.push(`${specification.name}: missing ${missing.join(', ')}`)
      return []
    }
    return [{
      schemaVersion: 1 as const,
      name: specification.name,
      state: createNicePoolState(dataset, {
        layout: '2x1',
        plots: specification.plots,
      }),
    }]
  })
  warning.value = missingMessages.length ? `Some plotting presets are unavailable — ${missingMessages.join('; ')}.` : ''
  return presets
}

function buildDataset(rows: NicePoolRow[]): DatasetInput {
  if (props.columnSchema?.length && props.datasetConfig) {
    // Plain-clone schema/config: NicePool validatePlotState uses structuredClone,
    // which rejects Vue reactive Proxies from packageSource refs.
    return packageNicePoolDataset(
      rows,
      plainJson(props.columnSchema),
      plainJson(props.datasetConfig),
    )
  }
  return nicePoolDataset(rows, props.definitions)
}

/** Deep plain copy for JSON-shaped NicePool payloads (state / presets / schema). */
function plainJson<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

function installPresetsAndDefault(dataset: DatasetInput): void {
  if (!element.value) return
  if (props.nicePoolPresets) {
    const packagedPresets = plainJson(props.nicePoolPresets)
    element.value.setNicePoolPresets(packagedPresets)
    if (packagedPresets[0]) {
      element.value.applyNicePoolPreset(packagedPresets[0].name)
    }
    warning.value = ''
    return
  }
  const presets = buildPresets(dataset)
  element.value.setNicePoolPresets(presets)
  if (presets[0]) element.value.applyNicePoolPreset(presets[0].name)
}

watch(
  () =>
    [
      props.rows,
      props.definitions,
      props.columnSchema,
      props.datasetConfig,
      props.nicePoolPresets,
      props.selectedTableId,
    ] as const,
  async ([rows]) => {
    await nextTick()
    if (!element.value) return
    if (!controlsInitialized) {
      element.value.setControlsCollapsed(true)
      controlsInitialized = true
    }
    if (!rows.length) {
      warning.value = ''
      installedTableKey = null
      installedRows = null
      return
    }
    const dataset = buildDataset(rows)
    element.value.setTheme(props.theme)
    element.value.setShowPresetEditing(false)
    const key = tableContractKey()
    const tableChanged = key !== installedTableKey
    try {
      if (tableChanged || installedTableKey === null) {
        element.value.setData(dataset)
        installPresetsAndDefault(dataset)
        installedTableKey = key
        installedRows = rows
        return
      }
      // Same table: refresh rows without resetting the active preset (e.g. Zarr recording switch).
      if (rows !== installedRows) {
        element.value.replaceData(dataset)
        installedRows = rows
      }
    } catch (reason) {
      warning.value = reason instanceof Error ? reason.message : String(reason)
    }
  },
  { immediate: true },
)
// Zarr path: peak ids match NicePool ``spikeNumber`` row ids.
watch(() => props.selectedPeakId, (id) => {
  if (isPackageTable()) return
  if (!props.pushSelectedPeak) return
  element.value?.setPrimarySelection(id)
})
// Package path: App maps file/sweep/spike → pooled source row ids; adapt for
// aggregate plots (file → aggregate:stem:"…") so the swarm highlights.
// Only push when ``pushPackageSelection`` is set (main-GUI → NicePool). A
// NicePool lasso/click may update bridge bookkeeping without requesting a push.
watch(
  () => [props.packageSelection, props.packageSelectionStem, props.pushPackageSelection] as const,
  async ([selection, _stem, push]) => {
    if (!push || !isPackageTable() || !selection || !element.value) return
    await nextTick()
    if (!element.value || !props.pushPackageSelection) return
    const state = element.value.getState()
    const active = state.plots[state.activePlotIndex]
    const dataLevel = active?.dataLevel ?? 'source'
    // Prefer stem encoded in the bridge selection (NicePool click) over
    // packageSelectionStem, which can lag one tick behind during file load.
    const stem =
      stemFromNicePoolSelection({
        selection,
        rows: props.rows,
        rowIdColumn: props.datasetConfig!.rowIdColumn,
      })
      ?? props.packageSelectionStem
      ?? null
    const adapted = adaptPackageSelectionForActivePlot({
      selection,
      dataLevel,
      groupByColumn: props.datasetConfig?.aggregation?.groupByColumn,
      stem,
    })
    try {
      element.value.setSelection(plainJson(adapted))
    } catch (reason) {
      // Aggregate id missing when the stem is filtered out of the active plot.
      if (reason instanceof RangeError) {
        element.value.setSelection({ primaryRowId: null, selectedRowIds: [] })
        return
      }
      throw reason
    }
  },
  { deep: true },
)
watch(() => props.theme, async (theme) => { await nextTick(); element.value?.setTheme(theme) })
function selection(event: Event): void { const id = (event as CustomEvent<{ primaryRowId: string | null }>).detail.primaryRowId; if (id) emit('select', id) }
</script>
<template>
  <section class="results">
    <header>
      <h2>{{ title ?? 'Analysis results' }}</h2>
      <label v-if="tableOptions?.length" class="table-switch">
        <span>Table</span>
        <select
          :value="selectedTableId ?? tableOptions[0]?.id"
          aria-label="NicePool table"
          @change="emit('selectTable', ($event.target as HTMLSelectElement).value)"
        >
          <option v-for="option in tableOptions" :key="option.id" :value="option.id">
            {{ option.label }}
          </option>
        </select>
      </label>
      <span>{{ rows.length }} rows</span>
    </header>
    <p v-if="warning" class="error" role="alert">{{ warning }}</p>
    <p v-if="!rows.length" class="empty">No rows for this table.</p>
    <nice-pool v-show="rows.length" ref="element" @nicepool-selection-change="selection" />
  </section>
</template>

<style scoped>
.table-switch {
  display: inline-flex;
  align-items: center;
  gap: 0.3rem;
  font-size: inherit;
}
.table-switch select {
  font: inherit;
}
</style>
