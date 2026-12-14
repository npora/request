import { isTimerDelay } from './utils/maxTimerDelay'
import { isRequestError, RequestError } from './errors/RequestError'
import { createTimeoutSignal } from './utils/createTimeoutSignal'
import { createAbortError } from './utils/createAbortError'
import { limitResponseSize } from './utils/parseResponse'

const methods = ['GET', 'POST', 'PUT', 'DELETE', 'PATCH'] as const

export interface JSONOptions extends Omit<RequestInit, 'body' | 'method'> {
  method?: typeof methods[number]
  json?: unknown
  timeout?: number
  maxResponseSize?: number
}

function prepare(options: JSONOptions) {
  try {
    const { timeout, maxResponseSize, json, method = 'GET', ...init } = options
    if (typeof options !== 'object' || Array.isArray(options) || !methods.includes(method) ||
        (timeout !== undefined && !isTimerDelay(timeout)) ||
        (maxResponseSize !== undefined && (!Number.isSafeInteger(maxResponseSize) || maxResponseSize < 0))) {
      throw new TypeError('Invalid JSON request')
    }
    const headers = new Headers(init.headers)
    if (!headers.has('accept')) headers.set('accept', 'application/json')
    let body: string | undefined
    if (json !== undefined) {
      body = JSON.stringify(json)
      if (method === 'GET' || !body) throw new TypeError('Invalid JSON request')
      if (!headers.has('content-type')) headers.set('content-type', 'application/json')
    }
    const timer = createTimeoutSignal(init.signal ?? undefined, timeout)
    return { init: { ...init, method, headers, body, signal: timer.signal }, clear: timer.clear, maxResponseSize }
  } catch (cause) {
    throw new RequestError('Invalid JSON request', { code: 'CONFIG_ERROR', cause })
  }
}

/** Single Fetch call for JSON endpoints. No client state, plugins or retries. */
export async function requestJSON<T = unknown>(
  url: string | URL, options: JSONOptions = {}
): Promise<T | undefined> {
  const { init, clear, maxResponseSize } = prepare(options)
  const { signal } = init
  let streamError: unknown
  const config = { url, signal, maxResponseSize }
  try {
    if (signal?.aborted) throw signal.reason
    const response = await fetch(url, init)
    if (!response.ok) {
      void response.body?.cancel().catch(() => {})
      throw new RequestError('HTTP request failed', { code: 'HTTP_ERROR', status: response.status })
    }
    if (response.status === 204 || response.status === 205) return undefined
    const text = await limitResponseSize(response, config, error => { streamError = error }).text()
    if (signal?.aborted) throw signal.reason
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
