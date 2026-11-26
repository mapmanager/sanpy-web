<script setup lang="ts">
import { computed } from 'vue'
import type { CatalogColumnSpec, CatalogRow } from '../models/sanPyPackage'
import { catalogHasAnalysis } from '../data/sanPyPackageLoader'

const props = defineProps<{
  rows: CatalogRow[]
  columns: CatalogColumnSpec[]
  selectedStem: string | null
}>()
const emit = defineEmits<{ select: [stem: string] }>()

const displayColumns = computed(() => props.columns.filter((column) => column.role === 'display'))

function cellText(row: CatalogRow, column: CatalogColumnSpec): string {
  const value = row[column.name]
  if (value === null || value === undefined || value === '') return '—'
  if (typeof value === 'boolean') return value ? 'yes' : 'no'
  return String(value)
}

function rowStem(row: CatalogRow): string {
  return typeof row.stem === 'string' ? row.stem : ''
}

function onSelect(row: CatalogRow): void {
  const stem = rowStem(row)
  if (!stem || !catalogHasAnalysis(row)) return
  emit('select', stem)
}
</script>

<template>
  <div class="table-scroll">
    <table>
      <thead>
        <tr>
          <th class="row-index" scope="col" aria-label="Row number">#</th>
          <th v-for="column in displayColumns" :key="column.name">{{ column.title }}</th>
        </tr>
      </thead>
      <tbody>
        <tr
          v-for="(row, index) in rows"
          :key="rowStem(row)"
          :class="{ selected: rowStem(row) === selectedStem, disabled: !catalogHasAnalysis(row) }"
          :tabindex="catalogHasAnalysis(row) ? 0 : -1"
          :aria-disabled="!catalogHasAnalysis(row)"
          @click="onSelect(row)"
          @keydown.enter="onSelect(row)"
        >
          <td class="row-index">{{ index + 1 }}</td>
          <td v-for="column in displayColumns" :key="column.name">{{ cellText(row, column) }}</td>
        </tr>
      </tbody>
    </table>
  </div>
</template>
