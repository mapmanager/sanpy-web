import { describe, expect, it } from 'vitest'
import { metadataDefinitionsFromJsonSchema } from '../src/data/jsonSchemaCardLabels'

describe('metadataDefinitionsFromJsonSchema', () => {
  it('maps property titles to display_name', () => {
    expect(
      metadataDefinitionsFromJsonSchema({
        type: 'object',
        properties: {
          animal_id: { type: 'string', title: 'Animal ID', enum: ['a', 'b'], default: 'a' },
          bare: { type: 'number' },
        },
      }),
    ).toEqual({
      animal_id: { display_name: 'Animal ID', choices: ['a', 'b'], default: 'a' },
      bare: { display_name: 'bare' },
    })
  })

  it('returns empty definitions for non-objects', () => {
    expect(metadataDefinitionsFromJsonSchema(null)).toEqual({})
    expect(metadataDefinitionsFromJsonSchema([])).toEqual({})
  })
})
