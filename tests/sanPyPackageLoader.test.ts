import { describe, expect, it } from 'vitest'
import {
  catalogColumnsFromSchema,
  catalogHasAnalysis,
  encodeRelativeResourcePath,
  loadSanPyPackage,
  loadSanPyPackageFile,
  packageResourceUrl,
  parseCatalogCsv,
} from '../src/data/sanPyPackageLoader'
import { openSanPyRoot } from '../src/data/collectionEntry'

const collection = {
  format: 'sanpy-package',
  version: '3',
  producer: { name: 'acqstore-dandi-export', entry: 'acqstore_dandi_export.cli' },
  package_root: 'sanpy',
  path_base: 'sanpy',
  catalog_csv: 'catalog.csv',
  catalog_schema: 'schemas/catalog.schema.json',
  run_dir: 'run',
  files_dir: 'files',
  nicepool_tables_dir: 'nicepool_tables',
  schemas_dir: 'schemas',
  schemas: {
    catalog: 'schemas/catalog.schema.json',
    ipfx_spike_params: 'schemas/ipfx_spike_params.schema.json',
    experimental_metadata: 'schemas/experimental_metadata.schema.json',
    file_metadata: 'schemas/file_metadata.schema.json',
  },
  nicepool_tables: [
    {
      id: 'all_spikes',
      label: 'All spikes',
      selection: 'spike',
      columns: 'nicepool_tables/all_spikes.columns.json',
      dataset: 'nicepool_tables/all_spikes.dataset.json',
      nicepool_state: 'nicepool_tables/all_spikes.nicepool_state.json',
      nicepool_presets: 'nicepool_tables/all_spikes.nicepool_presets.json',
      pooled_csv: 'nicepool_tables/all_spikes_pooled.csv',
    },
    {
      id: 'file_summary',
      label: 'File summary',
      selection: 'file',
      columns: 'nicepool_tables/file_summary.columns.json',
      dataset: 'nicepool_tables/file_summary.dataset.json',
      nicepool_state: 'nicepool_tables/file_summary.nicepool_state.json',
      nicepool_presets: 'nicepool_tables/file_summary.nicepool_presets.json',
      pooled_csv: 'nicepool_tables/file_summary_pooled.csv',
    },
  ],
  per_file_param_files: {
    ipfx_spike_params: 'ipfx_spike_params.json',
    train_params: 'train_params.json',
    ipfx_qc_criteria: 'ipfx_qc_criteria.json',
    experimental_metadata: 'experimental_metadata.json',
    file_metadata: 'file_metadata.json',
  },
  raw_nwb: { layout: 'mirror_ingest_relative' },
  trace_overlays: 'trace_overlays.json',
  n_files_listed: 1,
  n_files_mirrored: 1,
  n_files_analyzed: 1,
  n_files_analysis_failed: 0,
}

const catalogSchema = {
  type: 'object',
  properties: {
    file: { title: 'File', x_table: 'display', type: 'string' },
    stem: { title: 'Stem', x_table: 'hidden', type: 'string' },
    has_analysis: { title: 'Has analysis', x_table: 'display', type: 'boolean' },
    condition: { title: 'Condition', x_table: 'display', type: 'string' },
  },
}

const files: Record<string, string> = {
  'collection.json': JSON.stringify(collection),
  'catalog.csv':
    'file,stem,raw_nwb_relpath,has_analysis,condition,relative_dir,file_summary_json,all_spikes_csv\n' +
    'one.nwb,one,../sub-one/one.nwb,true,mouse,files/one,files/one/file_summary.json,files/one/all_spikes.csv\n',
  'trace_overlays.json': JSON.stringify({
    overlays: [
      {
        id: 'threshold',
        label: 'Threshold',
        x_result: 'threshold_t',
        y_result: 'threshold_v',
        point_id_result: 'spikeNumber',
        sweep_result: 'sweep_id',
      },
    ],
  }),
  'schemas/catalog.schema.json': JSON.stringify(catalogSchema),
  'schemas/experimental_metadata.schema.json': JSON.stringify({
    type: 'object',
    properties: { animal_id: { title: 'Animal ID', type: 'string' } },
  }),
  'schemas/file_metadata.schema.json': JSON.stringify({
    type: 'object',
    properties: { loadOK: { title: 'Load OK', type: 'boolean' } },
  }),
  'schemas/ipfx_spike_params.schema.json': JSON.stringify({
    type: 'object',
    properties: { dv_cutoff: { title: 'dV cutoff', type: 'number' } },
  }),
  'nicepool_tables/all_spikes.columns.json': JSON.stringify([
    { name: 'rowId', type: 'string', axis_label: 'Row ID', category: 'sanpy_pool' },
    { name: 'stem', type: 'string', axis_label: 'Recording', category: 'sanpy_pool', categorical: true },
    { name: 'spikeNumber', type: 'number', axis_label: 'Spike number', category: 'ipfx_spike' },
    { name: 'condition', type: 'string', axis_label: 'Condition', category: 'sanpy_metadata', categorical: true },
    { name: 'sanpy_epoch', type: 'number', axis_label: 'SanPy epoch', category: 'ipfx_spike', categorical: true },
  ]),
  'nicepool_tables/all_spikes.dataset.json': JSON.stringify({
    rowIdColumn: 'rowId',
    preFilterColumns: ['sanpy_epoch'],
    aggregation: { groupByColumn: 'stem', preserveColumns: ['condition'] },
  }),
  'nicepool_tables/all_spikes.nicepool_state.json': JSON.stringify({
    schemaVersion: 1,
    layout: '2x2',
    activePlotIndex: 0,
    plots: [{}, {}, {}, {}],
  }),
  'nicepool_tables/all_spikes.nicepool_presets.json': JSON.stringify([
    {
      schemaVersion: 1,
      name: 'Spike swarms 2x2',
      state: { schemaVersion: 1, layout: '2x2', activePlotIndex: 0, plots: [{}, {}, {}, {}] },
    },
  ]),
  'nicepool_tables/all_spikes_pooled.csv':
    'rowId,stem,spikeNumber,condition,sweep_id,sanpy_epoch,peak_v\n' +
    'one:0,one,0,mouse,0,1,40\none:1,one,1,mouse,0,1,41\n',
  'nicepool_tables/file_summary.columns.json': JSON.stringify([
    { name: 'stem', type: 'string', axis_label: 'Recording', category: 'file_summary' },
    { name: 'condition', type: 'string', axis_label: 'Condition', category: 'sanpy_metadata', categorical: true },
    { name: 'rheobase_pa', type: 'number', axis_label: 'Rheobase (pA)', category: 'file_summary' },
  ]),
  'nicepool_tables/file_summary.dataset.json': JSON.stringify({
    rowIdColumn: 'stem',
    preFilterColumns: ['condition'],
  }),
  'nicepool_tables/file_summary.nicepool_state.json': JSON.stringify({
    schemaVersion: 1,
    layout: '2x2',
    activePlotIndex: 0,
    plots: [{}, {}, {}, {}],
  }),
  'nicepool_tables/file_summary.nicepool_presets.json': JSON.stringify([
    {
      schemaVersion: 1,
      name: 'File summary swarms 2x2',
      state: { schemaVersion: 1, layout: '2x2', activePlotIndex: 0, plots: [{}, {}, {}, {}] },
    },
  ]),
  'nicepool_tables/file_summary_pooled.csv': 'stem,condition,rheobase_pa\none,mouse,50\n',
  'files/one/file_summary.json': JSON.stringify({ total_spikes: 2, sweep_features: [{ sweep_id: 0 }] }),
  'files/one/experimental_metadata.json': JSON.stringify({ animal_id: 'CG1' }),
  'files/one/file_metadata.json': JSON.stringify({ loadOK: true }),
  'files/one/ipfx_spike_params.json': JSON.stringify({ dv_cutoff: 20 }),
  'files/one/all_spikes.csv': 'spikeNumber,sweep_id,sanpy_epoch,peak_v\n0,0,1,40\n1,0,1,41\n',
}

function fetchFromMap(base = 'https://example.test/sanpy/'): typeof globalThis.fetch {
  const root = new URL(base)
  return async (input) => {
    const url = new URL(String(input))
    const relative = decodeURIComponent(url.pathname.slice(root.pathname.length))
    const body = files[relative]
    if (body === undefined) return new Response('missing', { status: 404 })
    return new Response(body, { status: 200, headers: { 'Content-Type': 'application/json' } })
  }
}

describe('packageResourceUrl', () => {
  it('encodes # so file paths are not truncated as fragments', () => {
    expect(encodeRelativeResourcePath('files/sub-M#19/file_summary.json')).toBe(
      'files/sub-M%2319/file_summary.json',
    )
    const url = packageResourceUrl(
      new URL('https://local.sanpy/dataset/sanpy/'),
      'files/sub-M#19-29511_x/file_summary.json',
    )
    expect(url.pathname).toBe('/dataset/sanpy/files/sub-M%2319-29511_x/file_summary.json')
    expect(url.hash).toBe('')
  })
})

describe('catalog helpers', () => {
  it('reads x_table roles from catalog schema', () => {
    expect(catalogColumnsFromSchema(catalogSchema).map((column) => [column.name, column.role])).toEqual([
      ['file', 'display'],
      ['stem', 'hidden'],
      ['has_analysis', 'display'],
      ['condition', 'display'],
    ])
  })

  it('parses has_analysis from catalog CSV cells', () => {
    const rows = parseCatalogCsv(files['catalog.csv']!)
    expect(catalogHasAnalysis(rows[0]!)).toBe(true)
  })
})

describe('loadSanPyPackage', () => {
  it('loads collection, catalog, and discovered NicePool tables', async () => {
    const loaded = await loadSanPyPackage('https://example.test/sanpy/', fetchFromMap())
    expect(loaded.collection.producer.name).toBe('acqstore-dandi-export')
    expect(loaded.catalogRows).toHaveLength(1)
    expect(loaded.nicePoolTables.map((table) => table.id)).toEqual(['all_spikes', 'file_summary'])
    const allSpikes = loaded.nicePoolTables[0]!
    const fileSummary = loaded.nicePoolTables[1]!
    expect(allSpikes.selection).toBe('spike')
    expect(allSpikes.label).toBe('All spikes')
    expect(allSpikes.columns[0]?.name).toBe('rowId')
    expect(allSpikes.dataset).toEqual({
      rowIdColumn: 'rowId',
      preFilterColumns: ['sanpy_epoch'],
      aggregation: { groupByColumn: 'stem', preserveColumns: ['condition'] },
    })
    expect(allSpikes.columns.find((column) => column.name === 'stem')?.axis_label).toBe('Recording')
    expect(allSpikes.presets[0]?.name).toBe('Spike swarms 2x2')
    expect(allSpikes.rows).toHaveLength(2)
    expect(fileSummary.selection).toBe('file')
    expect(fileSummary.dataset.rowIdColumn).toBe('stem')
    expect(fileSummary.presets[0]?.name).toBe('File summary swarms 2x2')
    expect(fileSummary.rows).toHaveLength(1)
    expect(loaded.traceOverlays[0]?.id).toBe('threshold')
    expect(loaded.traceOverlays[0]?.x_result).toBe('threshold_t')
  })

  it('loads an analyzed file with schema-derived card labels', async () => {
    const loaded = await loadSanPyPackage('https://example.test/sanpy/', fetchFromMap())
    const file = await loadSanPyPackageFile(loaded, loaded.catalogRows[0]!)
    expect(file.hasAnalysis).toBe(true)
    expect(file.spikes).toHaveLength(2)
    expect(file.rawNwbRelpath).toBe('../sub-one/one.nwb')
    expect(file.rawNwbUrl).toBeNull()
    expect(file.assetId).toBeNull()
    expect(file.neurosiftUrl).toBeNull()
    expect(file.experimentalMetadataDefinitions.animal_id?.display_name).toBe('Animal ID')
    expect(file.spikeParamsDefinitions.dv_cutoff?.display_name).toBe('dV cutoff')
  })

  it('resolves package under a parent folder sanpy/ prefix', async () => {
    const parentFetch: typeof globalThis.fetch = async (input) => {
      const url = new URL(String(input))
      if (url.pathname.endsWith('/collection.json') && !url.pathname.includes('/sanpy/')) {
        return new Response('missing', { status: 404 })
      }
      return fetchFromMap('https://example.test/dataset/sanpy/')(input)
    }
    const loaded = await loadSanPyPackage('https://example.test/dataset/', parentFetch)
    expect(loaded.root.href).toBe('https://example.test/dataset/sanpy/')
  })
})

describe('openSanPyRoot', () => {
  it('routes sanpy-package collections', async () => {
    const opened = await openSanPyRoot('https://example.test/sanpy/', fetchFromMap())
    expect(opened.kind).toBe('package')
  })

  it('routes sanpy-zarr collections', async () => {
    const zarr = {
      format: 'sanpy-zarr',
      version: '1.0-draft',
      id: 'c',
      name: 'Sample',
      created_at: '2026-01-01T00:00:00Z',
      members: [],
    }
    const fetchJson = async () => new Response(JSON.stringify(zarr), { status: 200 })
    const opened = await openSanPyRoot('https://example.test/sample.sanpy.zarr/', fetchJson)
    expect(opened.kind).toBe('zarr')
  })
})
