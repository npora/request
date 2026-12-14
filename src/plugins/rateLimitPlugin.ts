import { isRequestError } from '../errors'
import {
  aborted, checkPriority, clearRecordTimer, enqueue, limited, normalizeDuration, normalizeInteger,
  normalizeKey, removed, removeOwner, shiftQueue, type AdmissionQueue
} from './admissionQueue'
import type { RequestConfig } from '../types'
import type { RequestContext } from '../core/RequestContext'
import { MAX_TIMER_DELAY } from '../utils/maxTimerDelay'
import type { Plugin } from './Plugin'
import { resolveExtensionConfig } from './resolveExtensionConfig'
import { resolveRequestOrigin } from '../utils/resolveRequestOrigin'
import { parseRetryAfter } from '../utils/parseRetryAfter'

export interface RateLimitPluginOptions {
  /** Maximum transport attempts admitted during each rolling interval. */
  maxRequests?: number

  /** Rolling interval in milliseconds. @default 1000 */
  interval?: number

  /** Maximum queued attempts for each isolation key. @default 1000 */
  maxQueue?: number

  /** Maximum queue wait in milliseconds. @default 30000 */
  queueTimeout?: number

  /** Maximum inactive isolation states retained. @default 1000 */
  maxKeys?: number

  /** @default the resolved request origin or "default" */
  createKey?: (config: RequestConfig) => string

  /** Share 429 Retry-After cooldowns between requests with the same key. @default true */
  sharedRetryAfter?: boolean

  /** Maximum shared Retry-After cooldown in milliseconds. @default 60000 */
  maxRetryAfter?: number
}

export interface RateLimitState {
  remaining: number
  queued: number
  resetAt?: number

  cooldownUntil?: number
}

export interface RateLimitPlugin extends Plugin {
  getState(key: string): Readonly<RateLimitState>
}

interface RateLimitRecord extends AdmissionQueue {
  key: string
  timestamps: number[]
  timestampHead: number
  cooldownUntil?: number
}

interface NormalizedOptions {
  maxRequests: number
  interval: number
  maxQueue: number
  queueTimeout: number
  maxKeys: number
  createKey: (config: RequestConfig) => string
  sharedRetryAfter: boolean
  maxRetryAfter: number
}

export function rateLimitPlugin(
  options: RateLimitPluginOptions = {}
): RateLimitPlugin {
  const normalized = normalizeOptions(options)
  const records = new Map<string, RateLimitRecord>()
  let installations = 0

  return {
    name: 'rate-limit',

    getState(key) {
      const record = records.get(normalizeKey(key))

      if (!record) {
        return {
          remaining: normalized.maxRequests,
          queued: 0
        }
      }

      const now = Date.now()

      pruneTimestamps(record, now, normalized.interval)

      return createState(record, normalized, now)
    },

    install(context) {
      let active = true
      const owner = {}
      installations += 1

      context.hooks.onTransport(requestContext => {
        const requestOptions = resolveExtensionConfig(
          requestContext.config,
          'rateLimit'
        )

        if (requestOptions?.enabled === false) {
          return
        }

        if (!active) throw removed('Rate limit', requestContext.config)
        const priority = requestOptions?.priority
        if (priority !== undefined) checkPriority(priority, requestContext.config)
        const key = normalizeKey(
          requestOptions?.key ?? normalized.createKey(requestContext.config)
        )
        const now = Date.now()
        const record = getRecord(
          records,
          key,
          normalized.maxKeys,
          now,
          normalized.interval
        )

        pruneTimestamps(record, now, normalized.interval)
        requestContext.rateLimitApplied = true

        if (
          record.size === 0 &&
          (record.cooldownUntil ?? 0) <= now &&
          activeCount(record) < normalized.maxRequests
        ) {
          record.timestamps.push(now)
          return
        }

        if (requestContext.config.signal?.aborted) {
          throw aborted('Rate limit', requestContext.config)
        }

        if (record.size >= normalized.maxQueue) {
          throw limited('Rate limit', requestContext.config)
        }

        const timeout = normalizeDuration(
          requestOptions?.queueTimeout,
          normalized.queueTimeout
        )

        const startedAt = Date.now()

        return enqueue(record, requestContext.config, 'Rate limit', owner, timeout, priority, undefined, () => {
          schedule(record, records, normalized, active)
        }).then(() => {
          requestContext.rateLimitWaitTime += Math.max(
            0,
            Date.now() - startedAt
          )

          if (!active) {
            throw removed('Rate limit', requestContext.config)
          }
        })
      })

      const observeRetryAfter = (
        requestContext: RequestContext<unknown>
      ) => {
        if (!normalized.sharedRetryAfter) {
          return
        }

        const requestOptions = resolveExtensionConfig(
          requestContext.config,
          'rateLimit'
        )

        if (
          requestOptions?.enabled === false ||
          requestOptions?.sharedRetryAfter === false ||
          !isRateLimitError(requestContext)
        ) {
          return
        }

        const response = requestContext.response ?? (
          isRequestError(requestContext.error)
            ? requestContext.error.response
            : undefined
        )
        const delay = parseRetryAfter(response?.headers)

        if (delay === undefined) {
          return
        }

        const key = normalizeKey(
          requestOptions?.key ?? normalized.createKey(requestContext.config)
        )
        const now = Date.now()
        const record = getRecord(
          records,
          key,
          normalized.maxKeys,
          now,
          normalized.interval
        )
        const cooldownUntil = now + Math.min(
          delay,
          normalized.maxRetryAfter
        )

        if ((record.cooldownUntil ?? 0) >= cooldownUntil) {
          return
        }

        record.cooldownUntil = cooldownUntil
        clearRecordTimer(record)
        schedule(record, records, normalized, active)
      }

      context.hooks.onResponse(observeRetryAfter, {
        requiresRawResponse: false
      })
      context.hooks.onError(observeRetryAfter)

      return () => {
        active = false
        installations -= 1

        for (const record of records.values()) {
          removeOwner(record, owner, 'Rate limit')
        }

        if (installations === 0) records.clear()
      }
    }
  }
}

function isRateLimitError(requestContext: {
  response?: { status: number }
  error?: unknown
}): boolean {
  return requestContext.response?.status === 429 || (
    isRequestError(requestContext.error) &&
    requestContext.error.status === 429
  )
}

function schedule(
  record: RateLimitRecord,
  records: Map<string, RateLimitRecord>,
  options: NormalizedOptions,
  active: boolean
): void {
  if (!active || record.size === 0 || record.timer !== undefined) {
    return
  }

  const now = Date.now()

  pruneTimestamps(record, now, options.interval)

  if (
    record.cooldownUntil !== undefined &&
    record.cooldownUntil > now
  ) {
    const delay = Math.min(
      record.cooldownUntil - now,
      MAX_TIMER_DELAY
    )

    record.timer = setTimeout(() => {
      record.timer = undefined
      drain(record, records, options, active, Date.now())
    }, delay)
    return
  }

  record.cooldownUntil = undefined

  if (activeCount(record) < options.maxRequests) {
    drain(record, records, options, active, now)
    return
  }

  const resetAt = (record.timestamps[record.timestampHead] ?? now) +
    options.interval
  const delay = Math.max(0, Math.min(resetAt - now, MAX_TIMER_DELAY))

  record.timer = setTimeout(() => {
    record.timer = undefined
    drain(record, records, options, active, Date.now())
  }, delay)
}

function drain(
  record: RateLimitRecord,
  records: Map<string, RateLimitRecord>,
  options: NormalizedOptions,
  active: boolean,
  now: number
): void {
  if (!active || records.get(record.key) !== record) {
    return
  }

  pruneTimestamps(record, now, options.interval)

  if (
    record.cooldownUntil !== undefined &&
    record.cooldownUntil > now
  ) {
    schedule(record, records, options, active)
    return
  }

  record.cooldownUntil = undefined

  while (
    record.size > 0 &&
    activeCount(record) < options.maxRequests
  ) {
    const entry = shiftQueue(record)

    if (!entry) {
      break
    }

    record.timestamps.push(now)
    entry.resolve()
  }

  schedule(record, records, options, active)
}

function pruneTimestamps(
  record: RateLimitRecord,
  now: number,
  interval: number
): void {
  const threshold = now - interval

  while (
    record.timestampHead < record.timestamps.length &&
    (record.timestamps[record.timestampHead] ?? 0) <= threshold
  ) {
    record.timestampHead += 1
  }

  if (
    record.timestampHead >= 1024 &&
    record.timestampHead * 2 >= record.timestamps.length
  ) {
    record.timestamps = record.timestamps.slice(record.timestampHead)
    record.timestampHead = 0
  }
}

function activeCount(record: RateLimitRecord): number {
  return record.timestamps.length - record.timestampHead
}

function createState(
  record: RateLimitRecord,
  options: NormalizedOptions,
  now: number
): RateLimitState {
  if ((record.cooldownUntil ?? 0) <= now) {
    record.cooldownUntil = undefined
  }

  const count = activeCount(record)
  const resetAt = count > 0
    ? (record.timestamps[record.timestampHead] ?? now) + options.interval
    : undefined

  return {
    remaining: record.cooldownUntil !== undefined && record.cooldownUntil > now
      ? 0
      : Math.max(0, options.maxRequests - count),
    queued: record.size,
    ...(resetAt === undefined && record.cooldownUntil === undefined
      ? {}
      : {
          resetAt: Math.max(
            resetAt ?? 0,
            record.cooldownUntil ?? 0
          )
        }),
    ...(record.cooldownUntil === undefined
      ? {}
      : { cooldownUntil: record.cooldownUntil })
  }
}

function getRecord(
  records: Map<string, RateLimitRecord>,
  key: string,
  maxKeys: number,
  now: number,
  interval: number
): RateLimitRecord {
  const existing = records.get(key)

  if (existing) {
    return existing
  }

  trimRecords(records, Math.max(0, maxKeys - 1), now, interval)

  const record: RateLimitRecord = {
    key,
    timestamps: [],
    timestampHead: 0,
    size: 0
  }

  records.set(key, record)
  return record
}

function trimRecords(
  records: Map<string, RateLimitRecord>,
  maxKeys: number,
  now: number,
  interval: number
): void {
  for (const [key, record] of records) {
    if (records.size <= maxKeys) {
      return
    }

    pruneTimestamps(record, now, interval)

    if (
      record.size === 0 &&
      activeCount(record) === 0 &&
      (record.cooldownUntil ?? 0) <= now
    ) {
      clearRecordTimer(record)
      records.delete(key)
    }
  }
}

function normalizeOptions(options: RateLimitPluginOptions): NormalizedOptions {
  return {
    maxRequests: normalizeInteger(options.maxRequests, 10),
    interval: normalizePositiveDuration(options.interval, 1000),
    maxQueue: normalizeInteger(options.maxQueue, 1000, 0),
    queueTimeout: normalizeDuration(options.queueTimeout, 30000),
    maxKeys: normalizeInteger(options.maxKeys, 1000),
    createKey: options.createKey ?? resolveRequestOrigin,
    sharedRetryAfter: options.sharedRetryAfter ?? true,
    maxRetryAfter: normalizePositiveDuration(options.maxRetryAfter, 60000)
  }
}

function normalizePositiveDuration(
  value: number | undefined,
  fallback: number
): number {
  if (value === undefined || !Number.isFinite(value)) {
    return fallback
  }

  return Math.min(Math.max(1, value), MAX_TIMER_DELAY)
}
