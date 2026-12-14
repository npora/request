import { isRequestError, RequestError } from '../errors'
import type { RequestConfig, ResponseType } from '../types'
import {
  parseNdjson,
  parseServerSentEvents
} from './parseStreamingResponse'
import { getSseControl } from './sseControl'
import { decodedContentLength } from './decodedContentLength'

export { isBodylessResponse } from './isBodylessResponse'

/**
 * Bound a Fetch response before it can be cloned into multiple body branches.
 */
export function limitResponseSize(
  response: Response,
  config: RequestConfig,
  onError?: (error: unknown) => void
): Response {
  const maxSize = config.maxResponseSize

  if (
    maxSize === undefined ||
    !Number.isFinite(maxSize) ||
    !response.body
  ) {
    return response
  }

  rejectOversizedContentLength(response, maxSize, config)

  return wrapResponse(response, createResponseStream(
    response, config, maxSize, undefined, undefined, undefined, onError
  ))
}

/**
 * Keep request cancellation resources alive until a streaming response body
 * settles instead of releasing them as soon as response headers arrive.
 */
export function finalizeStreamingResponse(
  response: Response,
  signal: AbortSignal | null | undefined,
  config: RequestConfig,
  finalize: () => void,
  maxSize = Number.POSITIVE_INFINITY,
  idleTimeout = config.streamIdleTimeout
): Response {
  if (!response.body) {
    finalize()
    return response
  }

  rejectOversizedContentLength(response, maxSize, config)
  const stream = createResponseStream(
    response,
    config,
    maxSize,
    signal,
    finalize,
    idleTimeout
  )
  return wrapResponse(response, stream)
}

function wrapResponse(response: Response, stream: ReadableStream<Uint8Array>): Response {
  const wrapped = new Response(stream, {
    status: response.status,
    statusText: response.statusText,
    headers: response.headers
  })

  copyResponseMetadata(response, wrapped)

  return wrapped
}

/**
 * Parse a Fetch response with a body according to the request configuration.
 * Transports short-circuit bodyless responses before calling this function.
 */
export async function parseResponse<T = unknown>(
  response: Response,
  config: RequestConfig,
  resolvedResponseType?: ResponseType,
  responseSizeLimit = config.maxResponseSize,
  readSignal?: AbortSignal
): Promise<T> {
  const responseType =
    resolvedResponseType ?? resolveResponseType(response, config)
  const maxSize = responseSizeLimit
  const original = response
  let streamError: unknown

  try {
    if (isStreamingResponseType(responseType)) {
      if (maxSize !== undefined && Number.isFinite(maxSize)) {
        rejectOversizedContentLength(response, maxSize, config)
        response = new Response(response.body
          ? createResponseStream(response, config, maxSize)
          : null, response)
      }
      return parseStreamingResponse<T>(response, responseType, config, readSignal)
    }

    if (readSignal || Number.isFinite(maxSize)) {
      const limit = maxSize ?? Number.POSITIVE_INFINITY
      rejectOversizedContentLength(response, limit, config)

      // Use the same byte accounting, cancellation and reader ownership as
      // streaming responses. Keep the original response for custom parsers.
      response = new Response(response.body
        ? createResponseStream(response, config, limit, readSignal, undefined, undefined,
            error => { streamError = error })
        : null)

      // Consume the bounded stream before decoding multipart data: a native
      // parser may reject the MIME type without reading or releasing the body.
      if (responseType === 'formData') {
        response = new Response(await response.arrayBuffer(), { headers: original.headers })
      } else if (responseType === 'blob') {
        return new Blob([await response.arrayBuffer()], {
          type: original.headers.get('content-type') ?? ''
        }) as T
      }
    }

    switch (responseType) {
      case 'json':
        return config.parseJson
          ? await parseJsonText<T>(await response.text(), config, original)
          : (await response.json()) as T

      case 'blob':
        return (await response.blob()) as T

      case 'arrayBuffer':
        return (await response.arrayBuffer()) as T

      case 'bytes':
        return await readResponseBytes(response) as T

      case 'formData':
        return (await response.formData()) as T

      default:
        return (await response.text()) as T
    }
  } catch (cause) {
    // Chromium and Firefox may replace the stream failure with a generic
    // TypeError/AbortError when a native Response body method consumes it.
    const error = streamError ?? cause
    if (isRequestError(error)) {
      throw error
    }

    throw new RequestError('Failed to parse response', {
      code: 'PARSER_ERROR',
      status: original.status,
      config,
      cause: error
    })
  }
}

function rejectOversizedContentLength(
  response: Response,
  maxSize: number,
  config: RequestConfig
): void {
  if ((decodedContentLength(response.headers) ?? 0) <= maxSize) {
    return
  }

  const error = createSizeError(response, maxSize, config)

  void response.body?.cancel(error).catch(() => {
    // Preserve the size-limit error.
  })

  throw error
}

export function parseJsonText<T>(
  text: string,
  config: RequestConfig,
  response: Response
): T | Promise<T> {
  return (
    config.parseJson
      ? config.parseJson(text, { config, response })
      : JSON.parse(text)
  ) as T | Promise<T>
}

async function readResponseBytes(response: Response): Promise<Uint8Array> {
  const bytes = (response as Response & {
    bytes?: () => Promise<Uint8Array>
  }).bytes

  return typeof bytes === 'function'
    ? bytes.call(response)
    : new Uint8Array(await response.arrayBuffer())
}

function parseStreamingResponse<T>(
  response: Response,
  responseType: Extract<ResponseType, 'stream' | 'sse' | 'ndjson'>,
  config: RequestConfig,
  signal?: AbortSignal
): T {
  switch (responseType) {
    case 'sse':
      return parseServerSentEvents(
        response,
        config,
        getSseControl(config),
        signal
      ) as T

    case 'ndjson':
      return parseNdjson(response, config, signal) as T

    default:
      return response.body as T
  }
}

export function isStreamingResponseType(
  responseType: ResponseType | undefined
): responseType is Extract<ResponseType, 'stream' | 'sse' | 'ndjson'> {
  return responseType === 'stream' ||
    responseType === 'sse' ||
    responseType === 'ndjson'
}

export function resolveResponseType(
  response: Response,
  config: RequestConfig
): ResponseType {
  return config.responseType ?? detectResponseType(response)
}

/** Share reader ownership, size accounting, and cancellation cleanup. */
function createResponseStream(
  response: Response,
  config: RequestConfig,
  maxSize: number,
  signal?: AbortSignal | null,
  finalize?: () => void,
  idleTimeout?: number,
  onError?: (error: unknown) => void
): ReadableStream<Uint8Array> {
  const reader = response.body!.getReader()
  let size = 0
  let settled = false
  let pendingAbortError: unknown
  let onAbort: (() => void) | undefined
  let streamController: ReadableStreamDefaultController<Uint8Array>
  let idleTimer: ReturnType<typeof setTimeout> | undefined
  const clearIdle = () => {
    if (idleTimer !== undefined) clearTimeout(idleTimer)
    idleTimer = undefined
  }

  const settle = () => {
    if (settled) {
      return
    }

    settled = true
    clearIdle()
    if (onAbort) {
      try {
        signal?.removeEventListener('abort', onAbort)
      } catch {
        // Cleanup must continue if a custom signal rejects removal.
      }
      onAbort = undefined
    }
    reader.releaseLock()
    finalize?.()
  }
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      streamController = controller
    },

    async pull(controller) {
      try {
        if (idleTimeout) {
          idleTimer = setTimeout(() => fail(new RequestError(
            `Streaming response idle timeout after ${idleTimeout}ms`,
            { code: 'TIMEOUT_ERROR', status: response.status, config }
          )), idleTimeout)
        }
        const result = await reader.read()
        clearIdle()

        if (pendingAbortError) {
          const error = pendingAbortError

          settle()
          controller.error(error)
          return
        }

        if (settled) {
          return
        }

        if (result.done) {
          settle()
          controller.close()
          return
        }

        size += result.value.byteLength
        if (size > maxSize) {
          fail(createSizeError(response, maxSize, config))
          return
        }

        controller.enqueue(result.value)
      } catch (error) {
        if (settled) {
          return
        }

        settle()
        const failure = streamingReadError(error, signal, config)
        onError?.(failure)
        controller.error(failure)
      }
    },

    cancel(reason) {
      try {
        return reader.cancel(reason)
      } finally {
        settle()
      }
    }
  })

  function fail(error: unknown): void {
    if (settled) return
    onError?.(error)
    pendingAbortError = error
    void reader.cancel(error).catch(() => {})
    settle()
    streamController.error(error)
  }

  if (signal) {
    onAbort = () => {
      if (settled || pendingAbortError !== undefined) {
        return
      }

      const error = streamingReadError(signal.reason, signal, config)

      // Source cleanup may never settle. Abort must still discard queued data,
      // release reader ownership, and clear request timers immediately.
      fail(error)
    }

    try {
      signal.addEventListener('abort', onAbort, {
        once: true
      })

      if (signal.aborted) {
        onAbort?.()
      }
    } catch (error) {
      void reader.cancel(error).catch(() => {
        // Preserve the listener registration error.
      }).finally(settle)
      throw error
    }
  }
  return stream
}

function createSizeError(
  response: Response,
  maxSize: number,
  config: RequestConfig
): RequestError {
  return new RequestError(
    `Response body exceeds maxResponseSize ${maxSize}`,
    {
      code: 'RESPONSE_TOO_LARGE',
      status: response.status,
      config
    }
  )
}

function streamingReadError(
  error: unknown,
  signal: AbortSignal | null | undefined,
  config: RequestConfig
): unknown {
  if (!signal?.aborted) {
    return error
  }

  if (isRequestError(signal.reason)) {
    return new RequestError(signal.reason.message, {
      code: signal.reason.code,
      status: signal.reason.status,
      data: signal.reason.data,
      response: signal.reason.response,
      config,
      cause: signal.reason
    })
  }

  return new RequestError('Request aborted while consuming response', {
    code: 'ABORT_ERROR',
    config,
    cause: signal.reason ?? error
  })
}

function copyResponseMetadata(source: Response, target: Response): void {
  for (const key of ['url', 'redirected', 'type'] as const) {
    try {
      Object.defineProperty(target, key, {
        value: source[key],
        configurable: true
      })
    } catch {
      // Response metadata is best-effort across browser implementations.
    }
  }
}

function detectResponseType(response: Response): ResponseType {
  const contentType = response.headers.get('content-type')

  if (!contentType || contentType === 'text/plain') {
    return 'text'
  }

  if (contentType === 'application/json') {
    return 'json'
  }

  const parameterStart = contentType.indexOf(';')
  const mediaType = contentType
    .slice(0, parameterStart === -1 ? undefined : parameterStart)
    .trim()
    .toLowerCase()

  if (mediaType === 'text/event-stream') {
    return 'sse'
  }

  if (
    mediaType === 'application/x-ndjson' ||
    mediaType === 'application/ndjson' ||
    hasStructuredSuffix(mediaType, '+ndjson')
  ) {
    return 'ndjson'
  }

  if (
    mediaType === 'application/json' ||
    hasStructuredSuffix(mediaType, '+json')
  ) {
    return 'json'
  }

  return 'text'
}

function hasStructuredSuffix(mediaType: string, suffix: string): boolean {
  const slashIndex = mediaType.indexOf('/')
  const suffixStart = mediaType.length - suffix.length

  return slashIndex > 0 && suffixStart > slashIndex + 1 &&
    mediaType.endsWith(suffix)
}
