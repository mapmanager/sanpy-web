/** Map JSON Schema object properties to JsonValuesPanel label definitions. */

import type { MetadataDefinitions } from '../models/traceCollection'

function object(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/**
 * Build `{ key: { display_name } }` from a JSON Schema object's `properties`.
 *
 * Uses each property's `title` when present; otherwise the property name.
 * Optional `default` and string `enum` map onto the Zarr-compatible definition
 * shape so JsonValuesPanel needs no schema-specific branching.
 */
export function metadataDefinitionsFromJsonSchema(schema: unknown): MetadataDefinitions {
  if (!object(schema) || !object(schema.properties)) return {}
  const definitions: MetadataDefinitions = {}
  for (const [key, property] of Object.entries(schema.properties)) {
    if (!object(property)) continue
    const display_name = typeof property.title === 'string' && property.title
      ? property.title
      : key
    const definition: MetadataDefinitions[string] = { display_name }
    if ('default' in property) definition.default = property.default
    if (Array.isArray(property.enum) && property.enum.every((item) => typeof item === 'string')) {
      definition.choices = property.enum as string[]
    }
    definitions[key] = definition
  }
  return definitions
}
