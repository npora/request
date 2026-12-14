import type { HttpMethod } from './method'

export type CircuitState = 'closed' | 'open' | 'half-open'

export interface CircuitBreakerOptions {
  /**
   * Enable circuit-breaker protection for this request.
   *
   * @default true
   */
  enabled?: boolean

  /**
   * Override the isolation key for this request.
   */
  key?: string
}

export interface CircuitBreakerStateChange {
  key: string

  previousState: CircuitState

  state: CircuitState

  timestamp: number

  failures: number
}

/**
 * Per-request retry configuration used by the retry extension.
 */
export interface RetryOptions {
  retries?: number

  /**
   * HTTP methods that may be retried.
   *
   * @default GET, HEAD, OPTIONS, QUERY, PUT and DELETE
   */
  methods?: readonly HttpMethod[]

  /**
   * HTTP response status codes that may be retried.
   *
   * When omitted, HTTP 408, 425, 429, 5xx, and timed 413 responses are
   * retried. A configured 413 still requires a valid retry timing header.
   */
  statusCodes?: readonly number[]

  /**
   * Retry per-attempt timeout failures.
   *
   * @default true
   */
  retryOnTimeout?: boolean

  delay?:
    | number
    | ((attempt: number, error: unknown) => number | Promise<number>)

  /**
   * Respect Retry-After and common rate-limit reset response headers.
   *
   * @default true
   */
  respectRetryAfter?: boolean

  /**
   * Maximum retry delay in milliseconds.
   * Server retry delays above this limit stop retries instead of being shortened.
   *
   * @default 60000
   */
  maxDelay?: number

  /**
   * Randomize the configured retry delay.
   *
   * `true` applies full jitter between zero and the configured delay.
   * A function receives the pending retry event and returns the final delay.
   * Server-provided retry delays are not jittered.
   *
   * @default false
   */
  jitter?:
    | boolean
    | ((event: RetryEvent) => number | Promise<number>)

  /**
   * Maximum elapsed time across the initial request, retries and planned
   * retry delays.
   *
   * @default unlimited
   */
  maxElapsedTime?: number

  shouldRetry?: (
    error: unknown,
    attempt: number
  ) => boolean | undefined | Promise<boolean | undefined>

  /**
   * Observe a scheduled retry.
   *
   * Callback failures are isolated from the request lifecycle.
   */
  onRetry?: (event: RetryEvent) => void | Promise<void>
}

export interface RetryEvent {
  /**
   * One-based retry number.
   */
  attempt: number

  /**
   * Final delay before this retry in milliseconds.
   */
  delay: number

  /**
   * Time elapsed since the request started in milliseconds.
   */
  elapsedTime: number

  error: unknown
}

export interface CacheOptions {
  enabled?: boolean

  /**
   * Time in milliseconds before a cached response expires.
   * Use `0` to disable persistence or `Infinity` to retain it indefinitely.
   *
   * @default 30000
   */
  ttl?: number

  /**
   * Maximum time in milliseconds that an expired entry may be used after an
   * eligible network or 5xx failure. Response `stale-if-error` may shorten it.
   *
   * @default response stale-if-error, otherwise disabled
   */
  staleIfError?: number

  /**
   * Maximum time in milliseconds that an expired entry may be returned while
   * one deduplicated background refresh runs. The response directive may
   * shorten this window.
   *
   * @default response stale-while-revalidate, otherwise disabled
   */
  staleWhileRevalidate?: number

  key?: string

  /** Tags used for grouped cache invalidation. */
  tags?: readonly string[]

  /** Tags invalidated after this request settles successfully. */
  invalidateTags?: readonly string[]

  /**
   * Share one network operation between concurrent equivalent requests.
   *
   * @default true
   */
  dedupe?: boolean
}

/** Per-request settings for the small in-memory TTL cache. */
export interface MemoryCacheOptions {
  enabled?: boolean
  ttl?: number
  key?: string
}

export interface ConcurrencyOptions {
  /** Queue order within one key. Equal priorities use FIFO. @default 'normal' */
  priority?: 'high' | 'normal' | 'low'

  /**
   * Enable concurrency limiting for this request.
   *
   * @default true
   */
  enabled?: boolean

  /**
   * Override the isolation key for this request.
   */
  key?: string

  /**
   * Maximum time in milliseconds this request may wait for a permit.
   *
   * @default the plugin-level queueTimeout
   */
  queueTimeout?: number
}

export interface RateLimitOptions {
  /** Queue order within one key. Equal priorities use FIFO. @default 'normal' */
  priority?: 'high' | 'normal' | 'low'

  /** Enable request-rate limiting. @default true */
  enabled?: boolean

  /** Override the isolation key for this request. */
  key?: string

  /** Maximum time this transport attempt may wait for a permit. */
  queueTimeout?: number

  /** Participate in shared 429 Retry-After cooldowns. @default true */
  sharedRetryAfter?: boolean
}

export type OpenTelemetryAttributeValue =
  | string
  | number
  | boolean
  | readonly string[]
  | readonly number[]
  | readonly boolean[]

/** Per-request overrides for `openTelemetryPlugin()`. */
export interface OpenTelemetryOptions {
  /** Enable tracing for this request. @default true */
  enabled?: boolean

  /** Inject the active span context into request headers. @default true */
  propagate?: boolean

  /** Override the low-cardinality span name. */
  spanName?: string

  /** Additional span attributes. Values must not contain secrets. */
  attributes?: Readonly<Record<string, OpenTelemetryAttributeValue>>
}

/** Per-request overrides for `openTelemetryMetricsPlugin()`. */
export interface OpenTelemetryMetricsOptions {
  /** Enable metrics for this request. @default true */
  enabled?: boolean

  /** Measure returned stream consumption until completion or cancellation. @default true */
  measureStreamConsumption?: boolean

  /** Additional low-cardinality attributes. Values must not contain secrets. */
  attributes?: Readonly<Record<string, OpenTelemetryAttributeValue>>
}

export interface AuthOptions {
  token?: string | (() => string | Promise<string>)

  scheme?: string
}

export interface LoggerOptions {
  enabled?: boolean

  /**
   * Structured log destination.
   *
   * @default console
   */
  logger?: RequestLogger

  /**
   * Create the identifier shared by all lifecycle entries for a request.
   *
   * @default a plugin-local monotonic identifier
   */
  createRequestId?: () => string
}

export interface RequestLogEntry {
  type: 'request'

  requestId: string

  timestamp: number

  method: HttpMethod

  url: string
}

export interface ResponseLogEntry {
  type: 'response'

  requestId: string

  timestamp: number

  duration: number

  attempts: number

  method: HttpMethod

  url: string

  status: number
}

export interface ErrorLogEntry {
  type: 'error'

  requestId: string

  timestamp: number

  duration: number

  attempt: number

  method: HttpMethod

  url: string

  name: string

  message: string

  code?: string

  status?: number
}

export type LoggerEntry =
  | RequestLogEntry
  | ResponseLogEntry
  | ErrorLogEntry

export interface RequestLogger {
  info(
    message: string,
    entry: RequestLogEntry | ResponseLogEntry
  ): void | Promise<void>

  error(message: string, entry: ErrorLogEntry): void | Promise<void>
}

export type UploadData = FormData | Record<string, unknown>

export interface TransferProgress {
  /**
   * Cumulative number of bytes transferred.
   */
  loaded: number

  /**
   * Total transfer size when the runtime provides it.
   */
  total?: number

  /**
   * Progress ratio between 0 and 1 when total is available.
   */
  progress?: number

  /**
   * Bytes transferred since the previous progress event.
   */
  bytes?: number

  /**
   * Average transfer rate in bytes per second when measurable.
   */
  rate?: number

  /**
   * Estimated remaining seconds when total and rate are available.
   */
  estimated?: number
}

/**
 * Upload progress information.
 */
export interface UploadProgress extends TransferProgress {}

export interface UploadOptions {
  data: UploadData

  /**
   * Called while XMLHttpRequest uploads the request body.
   */
  onProgress?: (progress: UploadProgress) => void
}

/**
 * Download progress information.
 */
export interface DownloadProgress extends TransferProgress {}

export type DownloadOutput = 'blob' | 'stream'

export interface DownloadOptions {
  /**
   * Returned download representation.
   *
   * `stream` requires Fetch response-stream support and preserves backpressure
   * without buffering the complete response in memory.
   *
   * @default 'blob'
   */
  output?: DownloadOutput

  /**
   * Reserved legacy field. It does not save or rename the returned Blob.
   *
   * @deprecated This field currently has no effect.
   */
  filename?: string

  /**
   * Called while the response stream is being consumed.
   */
  onProgress?: (progress: DownloadProgress) => void
}
