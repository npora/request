import { RequestError } from '../errors'

export interface TimeoutSignalResult {
  signal?: AbortSignal
  clear: () => void
}

export function createTimeoutSignal(
  signal?: AbortSignal,
  timeout?: number,
  timeoutMessage = `Request timeout after ${timeout}ms`
): TimeoutSignalResult {
  if (!timeout || timeout <= 0 || signal?.aborted) {
    return {
      signal,
      clear: noop
    }
  }

  const controller = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined
  let onAbort: (() => void) | undefined

  const clear = () => {
    if (timer !== undefined) {
      clearTimeout(timer)
      timer = undefined
    }

    if (signal && onAbort) {
      try {
        signal.removeEventListener('abort', onAbort)
      } catch {
        // Cleanup must continue for custom signal implementations.
      }
      onAbort = undefined
    }
  }

  const result = { signal: controller.signal, clear }
  try {
    if (signal) {
      onAbort = () => {
        clear()
        controller.abort(signal.reason ?? new RequestError('Request aborted', { code: 'ABORT_ERROR' }))
      }
      signal.addEventListener('abort', onAbort, { once: true })
      // Abort events are not replayed when registration races cancellation.
      if (signal.aborted) onAbort?.()
      if (controller.signal.aborted) return result
    }

    timer = setTimeout(() => {
      clear()
      controller.abort(
        new RequestError(timeoutMessage, {
          code: 'TIMEOUT_ERROR'
        })
      )
    }, timeout)
  } catch (error) {
    clear()
    throw error
  }

  if (controller.signal.aborted) {
    clear()
  }

  return result
}

function noop(): void {}
