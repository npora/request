import { isTimerDelay } from './utils/maxTimerDelay'
import { isRequestError, RequestError } from './errors/RequestError'
import { createTimeoutSignal } from './utils/createTimeoutSignal'
import { createAbortError } from './utils/createAbortError'
import { limitResponseSize } from './utils/parseResponse'

export interface JSONOptions extends Omit<RequestInit, 'body' | 'method'> {
  method?: 'GET' | 'POST' | 'PUT' | 'DELETE' | 'PATCH'
  json?: unknown
  timeout?: number
  maxResponseSize?: number
}

function prepare(options: JSONOptions) {
  const { timeout, maxResponseSize, json, method = 'GET', ...init } = options
  try {
    if (timeout !== undefined && !isTimerDelay(timeout)) {
      throw new RangeError('Invalid timeout')
    }
    if (maxResponseSize !== undefined && (!Number.isSafeInteger(maxResponseSize) || maxResponseSize < 0)) {
      throw new RangeError('Invalid response limit')
    }
    const headers = new Headers(init.headers)
    if (!headers.has('accept')) headers.set('accept', 'application/json')
    const body = json === undefined ? undefined : JSON.stringify(json)
    if (json !== undefined && (!body || method === 'GET')) {
      throw new TypeError('Expected a JSON body on a write method')
    }
    if (body && !headers.has('content-type')) headers.set('content-type', 'application/json')
    const timer = createTimeoutSignal(init.signal ?? undefined, timeout)
    return { init: { ...init, method, headers, body, signal: timer.signal }, clear: timer.clear }
  } catch (cause) {
    throw new RequestError('Invalid JSON request', { code: 'CONFIG_ERROR', cause })
  }
}

/** Single Fetch call for JSON endpoints. No client state, plugins or retries. */
export async function requestJSON<T = unknown>(
  url: string | URL, options: JSONOptions = {}
): Promise<T | undefined> {
  const { init, clear } = prepare(options)
  const { signal } = init
  let streamError: unknown
  const config = { url, signal, maxResponseSize: options.maxResponseSize }
  try {
    if (signal?.aborted) throw createAbortError(signal.reason, config)
    const response = await fetch(url, init)
    if (!response.ok) {
      void response.body?.cancel().catch(() => {})
      throw new RequestError('HTTP request failed', { code: 'HTTP_ERROR', status: response.status })
    }
    if (response.status === 204 || response.status === 205) return undefined
    const text = await limitResponseSize(response, config, error => { streamError = error }).text()
    if (signal?.aborted) throw createAbortError(signal.reason, config)
    if (!text) return undefined
    try {
      return JSON.parse(text) as T
    } catch (cause) {
      throw new RequestError('Invalid JSON response', { code: 'PARSER_ERROR', status: response.status, cause })
    }
  } catch (cause) {
    if (signal?.aborted) throw createAbortError(signal.reason, config, cause)
    if (isRequestError(streamError)) throw streamError
    if (isRequestError(cause)) throw cause
    throw new RequestError('JSON request failed', { code: 'NETWORK_ERROR', cause: streamError ?? cause })
  } finally {
    clear()
  }
}
