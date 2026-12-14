import { RequestError } from './errors'
import type { Plugin } from './plugins/Plugin'
import { createAbortError, throwIfAborted } from './utils/createAbortError'
import { isTimerDelay } from './utils/maxTimerDelay'

export interface OfflinePluginOptions {
  /** Per-request waiting time in ms. Zero rejects immediately. @default 30000 */
  timeout?: number
  /** Maximum pending requests per client. @default 100 */
  maxQueue?: number
  /** Synchronous connectivity hint, checked again when the online event fires. */
  isOnline?: () => boolean
  /** Dispatches the online event. Defaults to the browser or worker global. */
  target?: Pick<EventTarget, 'addEventListener' | 'removeEventListener'>
}

/** Hold safe reads before their first attempt. Never replays a dispatched request. */
export function offlinePlugin({
  timeout = 30000,
  maxQueue = 100,
  isOnline = () => globalThis.navigator?.onLine !== false,
  target = globalThis
}: OfflinePluginOptions = {}): Plugin {
  if (!isTimerDelay(timeout) || !Number.isSafeInteger(maxQueue) || maxQueue < 0 ||
      typeof isOnline !== 'function') {
    throw new RequestError('Invalid offline options', { code: 'CONFIG_ERROR' })
  }

  function online(): boolean {
    try {
      const status = isOnline()
      if (typeof status !== 'boolean') throw new TypeError('Expected a boolean')
      return status
    } catch (cause) {
      throw new RequestError('Cannot determine network status', { code: 'CONFIG_ERROR', cause })
    }
  }

  return {
    name: 'offline',
    priority: 1000,
    install(context) {
      let active = true
      const removed = () => new RequestError('Offline plugin removed', { code: 'ABORT_ERROR' })
      const pending = new Set<(error?: unknown) => void>()
      const onOnline = () => {
        try {
          if (online()) pending.forEach(finish => finish())
        } catch (error) {
          pending.forEach(finish => finish(error))
        }
      }

      context.hooks.onRequest(({ config }) => {
        if (!active) throw removed()
        throwIfAborted(config)
        if (online()) return

        const method = config.method ?? 'GET'
        if (method !== 'GET' && method !== 'HEAD' && method !== 'OPTIONS') {
          throw new RequestError('Cannot send this method offline', { code: 'NETWORK_ERROR', config })
        }
        if (pending.size >= maxQueue) {
          throw new RequestError('Offline queue is full', { code: 'CONCURRENCY_LIMIT', config })
        }
        const deadline = () => new RequestError('Offline wait timed out', { code: 'TIMEOUT_ERROR', config })
        if (timeout === 0) throw deadline()

        return new Promise<void>((resolve, reject) => {
          const { signal } = config
          let timer: ReturnType<typeof setTimeout> | undefined
          const abort = () => finish(createAbortError(signal?.reason, config))
          const finish = (error?: unknown) => {
            if (!pending.delete(finish)) return
            if (timer !== undefined) clearTimeout(timer)
            try { signal?.removeEventListener('abort', abort) } catch { /* custom signal */ }
            if (!pending.size) {
              try { target.removeEventListener('online', onOnline) } catch { /* custom target */ }
            }
            if (error === undefined) resolve()
            else reject(error)
          }
          pending.add(finish)
          try {
            signal?.addEventListener('abort', abort, { once: true })
            if (signal?.aborted) abort()
            if (!pending.has(finish)) return
            timer = setTimeout(() => finish(deadline()), timeout)
            if (!pending.has(finish)) {
              clearTimeout(timer)
              return
            }
            if (pending.size === 1) target.addEventListener('online', onOnline)
            // The status may have changed between the initial check and listener setup.
            if (pending.has(finish)) onOnline()
          } catch (cause) {
            finish(new RequestError('Cannot observe network changes', { code: 'CONFIG_ERROR', config, cause }))
          }
        })
      })
      return () => {
        active = false
        pending.forEach(finish => finish(removed()))
      }
    }
  }
}
