import { waitForSignal } from './utils/waitForSignal'

export interface RequestScope {
  readonly signal: AbortSignal
  /** Pass the supplied signal to each operation that should stop on cancellation. */
  run<T>(task: (signal: AbortSignal) => T | PromiseLike<T>): Promise<T>
  /** Terminal for this scope. Later calls to run reject without starting work. */
  abort(reason?: unknown): void
}

/** Group requests by component, route or account without mutating client defaults. */
export function createRequestScope(): RequestScope {
  const controller = new AbortController()
  const signal = controller.signal
  return {
    signal,
    run: task => waitForSignal(() => task(signal), { signal, url: '' }),
    abort: reason => controller.abort(reason)
  }
}
