import { describe, expect, it } from 'vitest'
import {
  availableClampModes,
  clampModeLabel,
  modeSweepsShareSignalX,
  nearestSweepInMode,
  stepSweepInMode,
  sweepsForMode,
  type PackageNwbSweepRef,
} from '../src/data/packageNwbIcephys'

function sweep(
  sweepIndex: number,
  mode: PackageNwbSweepRef['mode'],
  options?: { sampleCount?: number; rateHz?: number },
): PackageNwbSweepRef {
  return {
    sweepIndex,
    sweepNumber: sweepIndex,
    responseName: `r${sweepIndex}`,
    stimulusName: null,
    mode,
    sampleCount: options?.sampleCount ?? 1,
    rateHz: options?.rateHz ?? 20_000,
  }
}

describe('clamp mode toolbar helpers', () => {
  const mixed = [
    sweep(0, 'voltage_clamp'),
    sweep(1, 'current_clamp'),
    sweep(2, 'voltage_clamp'),
    sweep(3, 'current_clamp'),
  ]

  it('labels modes for the sweep toolbar', () => {
    expect(clampModeLabel('current_clamp')).toBe('I-Clamp')
    expect(clampModeLabel('voltage_clamp')).toBe('V-Clamp')
  })

  it('lists available modes in fixed I-Clamp then V-Clamp order', () => {
    expect(availableClampModes(mixed)).toEqual(['current_clamp', 'voltage_clamp'])
    expect(availableClampModes([sweep(0, 'voltage_clamp')])).toEqual(['voltage_clamp'])
    expect(availableClampModes([])).toEqual([])
  })

  it('filters absolute sweep indices by mode', () => {
    expect(sweepsForMode(mixed, 'current_clamp')).toEqual([1, 3])
    expect(sweepsForMode(mixed, 'voltage_clamp')).toEqual([0, 2])
  })

  it('steps within a mode-filtered index list', () => {
    expect(stepSweepInMode([1, 3], 1, 1)).toBe(3)
    expect(stepSweepInMode([1, 3], 3, -1)).toBe(1)
    expect(stepSweepInMode([1, 3], 1, -1)).toBeNull()
    expect(stepSweepInMode([1, 3], 3, 1)).toBeNull()
    expect(stepSweepInMode([1, 3], 0, 1)).toBe(1)
    expect(stepSweepInMode([], 0, 1)).toBeNull()
  })

  it('snaps a typed absolute index into the selected mode', () => {
    expect(nearestSweepInMode([1, 3], 1)).toBe(1)
    expect(nearestSweepInMode([1, 3], 2)).toBe(1)
    expect(nearestSweepInMode([1, 3], 4)).toBe(3)
    expect(nearestSweepInMode([], 2)).toBe(2)
  })

  it('detects shared signal-viewer X calibration within a mode', () => {
    expect(modeSweepsShareSignalX(mixed, 'current_clamp')).toBe(true)
    expect(modeSweepsShareSignalX([
      sweep(0, 'current_clamp', { sampleCount: 100, rateHz: 20_000 }),
      sweep(1, 'current_clamp', { sampleCount: 200, rateHz: 20_000 }),
    ], 'current_clamp')).toBe(false)
    expect(modeSweepsShareSignalX([
      sweep(0, 'current_clamp', { sampleCount: 100, rateHz: 20_000 }),
      sweep(1, 'current_clamp', { sampleCount: 100, rateHz: 10_000 }),
    ], 'current_clamp')).toBe(false)
    expect(modeSweepsShareSignalX([
      sweep(0, 'current_clamp', { sampleCount: 100, rateHz: 20_000 }),
      sweep(1, 'voltage_clamp', { sampleCount: 50, rateHz: 50_000 }),
    ], 'current_clamp')).toBe(true)
    expect(modeSweepsShareSignalX([], 'current_clamp')).toBe(false)
  })
})
