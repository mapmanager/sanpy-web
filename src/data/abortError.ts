/**
 * DOM AbortError helpers shared by package NWB open / plot cancellation.
 */

/**
 * Build a standard abort rejection the signal-viewer engine recognizes.
 *
 * @param message - Optional abort message
 * @returns ``DOMException`` with ``name === 'AbortError'``
 */
export function abortError(message = 'The operation was aborted.'): DOMException {
  return new DOMException(message, 'AbortError')
}

/**
 * True when ``reason`` is a cancelled operation (not a real failure).
 *
 * @param reason - Caught rejection value
 */
export function isAbortError(reason: unknown): boolean {
  return reason instanceof DOMException && reason.name === 'AbortError'
}

/**
 * Throw {@link abortError} when the signal is already aborted.
 *
 * @param signal - Optional abort signal
 */
export function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) throw abortError()
}
