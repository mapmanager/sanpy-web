import { describe, expect, it } from 'vitest'
import { abortError, isAbortError, throwIfAborted } from '../src/data/abortError'

describe('abortError helpers', () => {
  it('builds a DOM AbortError', () => {
    const error = abortError('cancelled')
    expect(error).toBeInstanceOf(DOMException)
    expect(error.name).toBe('AbortError')
    expect(isAbortError(error)).toBe(true)
    expect(isAbortError(new Error('nope'))).toBe(false)
  })

  it('throwIfAborted only throws when aborted', () => {
    const controller = new AbortController()
    expect(() => throwIfAborted(controller.signal)).not.toThrow()
    controller.abort()
    expect(() => throwIfAborted(controller.signal)).toThrow(
      expect.objectContaining({ name: 'AbortError' }),
    )
  })
})
