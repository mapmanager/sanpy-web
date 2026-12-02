import { describe, expect, it } from 'vitest'
import { shouldPushSelectionToNicePool } from '../src/data/nicePoolSelectionPush'

describe('shouldPushSelectionToNicePool', () => {
  it('pushes only main-GUI originated selection into NicePool', () => {
    expect(shouldPushSelectionToNicePool('main-gui')).toBe(true)
    expect(shouldPushSelectionToNicePool('nicepool')).toBe(false)
  })
})
