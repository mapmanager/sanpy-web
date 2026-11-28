<script setup lang="ts">
import { ExternalLink } from '@lucide/vue'
import { computed, nextTick, ref, watch } from 'vue'
import type { CatalogColumnSpec, CatalogRow } from '../models/sanPyPackage'
import { catalogHasAnalysis } from '../data/sanPyPackageLoader'
import { catalogNeurosiftUrl } from '../data/neurosiftLinks'

type SortDirection = 'asc' | 'desc'

const props = defineProps<{
  rows: CatalogRow[]
  columns: CatalogColumnSpec[]
  selectedStem: string | null
  /** Client-only: stems whose NWB has finished loading this session. */
  loadedStems?: ReadonlySet<string>
  selectable?: (row: CatalogRow) => boolean
}>()
const emit = defineEmits<{ select: [stem: string] }>()

const scrollRoot = ref<HTMLElement | null>(null)
const sortColumn = ref<string | null>(null)
const sortDirection = ref<SortDirection>('asc')
const displayColumns = computed(() => props.columns.filter((column) => column.role === 'display'))

const sortedRows = computed(() => {
  const column = sortColumn.value
  if (!column) return props.rows
  const direction = sortDirection.value === 'asc' ? 1 : -1
  return [...props.rows].sort((left, right) => direction * compareCell(left[column], right[column]))
})

function compareCell(a: CatalogRow[string], b: CatalogRow[string]): number {
  if (a === b) return 0
  if (a === null || a === undefined || a === '') return 1
  if (b === null || b === undefined || b === '') return -1
  if (typeof a === 'number' && typeof b === 'number') return a - b
  if (typeof a === 'boolean' && typeof b === 'boolean') return Number(a) - Number(b)
  return String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: 'base' })
}

function cycleSort(column: CatalogColumnSpec): void {
  if (sortColumn.value !== column.name) {
    sortColumn.value = column.name
    sortDirection.value = 'asc'
    return
  }
  if (sortDirection.value === 'asc') {
    sortDirection.value = 'desc'
    return
  }
  sortColumn.value = null
  sortDirection.value = 'asc'
}

function sortIndicator(column: CatalogColumnSpec): string {
  if (sortColumn.value !== column.name) return ''
  return sortDirection.value === 'asc' ? ' ↑' : ' ↓'
}

function ariaSort(column: CatalogColumnSpec): 'ascending' | 'descending' | 'none' {
  if (sortColumn.value !== column.name) return 'none'
  return sortDirection.value === 'asc' ? 'ascending' : 'descending'
}

const megabytes = new Intl.NumberFormat(undefined, {
  minimumFractionDigits: 1,
  maximumFractionDigits: 1,
})

function cellText(row: CatalogRow, column: CatalogColumnSpec): string {
  const value = row[column.name]
  if (value === null || value === undefined || value === '') return '—'
  if (column.format === 'megabytes' && typeof value === 'number') return megabytes.format(value / 1_000_000)
  if (typeof value === 'boolean') return value ? 'yes' : 'no'
  return String(value)
}

function rowStem(row: CatalogRow): string {
  return typeof row.stem === 'string' ? row.stem : ''
}

function canSelect(row: CatalogRow): boolean {
  return props.selectable ? props.selectable(row) : catalogHasAnalysis(row)
}

function onSelect(row: CatalogRow): void {
  const stem = rowStem(row)
  if (!stem || !canSelect(row)) return
  emit('select', stem)
}

/** True when this stem's NWB finished loading in the current package session. */
function isLoaded(row: CatalogRow): boolean {
  const stem = rowStem(row)
  return Boolean(stem && props.loadedStems?.has(stem))
}

/** Catalog ``neurosift_url`` when present. */
function neurosiftHref(row: CatalogRow): string | null {
  return catalogNeurosiftUrl(row.neurosift_url)
}

async function scrollSelectedIntoView(): Promise<void> {
  if (!props.selectedStem) return
  await nextTick()
  const row = scrollRoot.value?.querySelector('tr.selected')
  if (row instanceof HTMLElement) {
    row.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }
}

watch(() => props.selectedStem, () => {
  void scrollSelectedIntoView()
}, { immediate: true })
</script>

<template>
  <div ref="scrollRoot" class="table-scroll">
    <table>
      <thead>
        <tr>
          <th class="row-index" scope="col" aria-label="Row number"></th>
          <th class="loaded-flag" scope="col" title="Loaded this session" aria-label="Loaded"></th>
          <th class="neurosift-flag" scope="col" title="Open in Neurosift" aria-label="Neurosift"></th>
          <th
            v-for="column in displayColumns"
            :key="column.name"
            scope="col"
            :aria-sort="ariaSort(column)"
          >
            <button
              type="button"
              class="sort-header"
              @click.stop="cycleSort(column)"
            >
              {{ column.title }}{{ sortIndicator(column) }}
            </button>
          </th>
        </tr>
      </thead>
      <tbody>
        <tr
          v-for="(row, index) in sortedRows"
          :key="rowStem(row)"
          :class="{ selected: rowStem(row) === selectedStem, disabled: !canSelect(row) }"
          :tabindex="canSelect(row) ? 0 : -1"
          :aria-disabled="!canSelect(row)"
          @click="onSelect(row)"
          @keydown.enter="onSelect(row)"
        >
          <td class="row-index">{{ index + 1 }}</td>
          <td class="loaded-flag" :aria-label="isLoaded(row) ? 'Loaded' : 'Not loaded'">
            {{ isLoaded(row) ? '✓' : '' }}
          </td>
          <td class="neurosift-flag">
            <a
              v-if="neurosiftHref(row)"
              class="neurosift-link"
              :href="neurosiftHref(row)!"
              target="_blank"
              rel="noopener noreferrer"
              title="Open in Neurosift"
              aria-label="Open in Neurosift"
              @click.stop
            >
              <ExternalLink :size="14" aria-hidden="true" />
            </a>
          </td>
          <td v-for="column in displayColumns" :key="column.name">{{ cellText(row, column) }}</td>
        </tr>
      </tbody>
    </table>
  </div>
</template>

<style scoped>
.sort-header {
  display: inline;
  margin: 0;
  padding: 0;
  border: 0;
  background: transparent;
  color: inherit;
  font: inherit;
  cursor: pointer;
  text-align: left;
}
.sort-header:hover {
  text-decoration: underline;
}
.row-index,
.loaded-flag,
.neurosift-flag {
  width: 2.25rem;
  text-align: center;
  white-space: nowrap;
}
.neurosift-link {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: var(--muted, #94a3b8);
}
.neurosift-link:hover {
  color: var(--text, #e2e8f0);
}
</style>
