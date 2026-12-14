import {
  aborted, checkPriority, enqueue, limited, normalizeDuration, normalizeInteger,
  normalizeKey, removed, removeOwner, shiftQueue, type AdmissionQueue
} from './admissionQueue'
import type { RequestConfig } from '../types'
import type { Plugin } from './Plugin'
import { resolveRequestOrigin } from '../utils/resolveRequestOrigin'
import { resolveExtensionConfig } from './resolveExtensionConfig'

export interface ConcurrencyPluginOptions {
  /**
   * Maximum active logical requests for each isolation key.
   *
   * @default 10
   */
  maxConcurrent?: number

  /**
   * Maximum queued requests for each isolation key.
   * Set to zero to reject instead of waiting.
   *
   * @default 1000
   */
  maxQueue?: number

  /**
   * Maximum time in milliseconds a request may wait for a permit.
   *
   * @default 30000
   */
  queueTimeout?: number

  /**
   * Maximum inactive isolation states retained by this plugin instance.
   * Active and queued states are never evicted and may temporarily exceed
   * the limit.
   *
   * @default 1000
   */
  maxKeys?: number

  /**
   * Create the default isolation key for a request.
   *
   * @default the resolved request origin or "default"
   */
  createKey?: (config: RequestConfig) => string
}

export interface ConcurrencyState {
  active: number
  queued: number
}

export interface ConcurrencyPlugin extends Plugin {
  getState(key: string): Readonly<ConcurrencyState>
}

interface ConcurrencyRecord extends AdmissionQueue {
  key: string
  active: number
}

interface NormalizedOptions {
  maxConcurrent: number
  maxQueue: number
  queueTimeout: number
  maxKeys: number
  createKey: (config: RequestConfig) => string
}

export function concurrencyPlugin(
  options: ConcurrencyPluginOptions = {}
): ConcurrencyPlugin {
  const normalized = normalizeOptions(options)
  const records = new Map<string, ConcurrencyRecord>()
  let installations = 0

  return {
    name: 'concurrency',

    getState(key) {
      const record = records.get(normalizeKey(key))

      return {
        active: record?.active ?? 0,
        queued: record?.size ?? 0
      }
    },

    install(context) {
      const admissions = new Map<object, ConcurrencyRecord>()
      const owner = {}
      installations += 1
      let active = true

      context.hooks.onRequest(requestContext => {
        const requestOptions = resolveExtensionConfig(
          requestContext.config,
          'concurrency'
        )

        if (requestOptions?.enabled === false) {
          return
        }

        if (!active) throw removed('Concurrency', requestContext.config)
        const priority = requestOptions?.priority
        if (priority !== undefined) checkPriority(priority, requestContext.config)
        const key = normalizeKey(
          requestOptions?.key ?? normalized.createKey(requestContext.config)
        )
        const record = getRecord(records, key, normalized.maxKeys)

        if (record.active < normalized.maxConcurrent) {
          record.active += 1
          admissions.set(requestContext, record)
          return
        }

        if (requestContext.config.signal?.aborted) {
          throw aborted('Concurrency', requestContext.config)
        }

        if (record.size >= normalized.maxQueue) {
          throw limited('Concurrency', requestContext.config)
        }

        const timeout = normalizeDuration(
          requestOptions?.queueTimeout,
          normalized.queueTimeout
        )

        return enqueue(record, requestContext.config, 'Concurrency', owner, timeout, priority, () => {
          admissions.set(requestContext, record)
        }).then(() => {
          if (!active) {
            throw removed('Concurrency', requestContext.config)
          }
        })
      })

      context.hooks.onSettled(requestContext => {
        const record = admissions.get(requestContext)

        if (!record) {
          return
        }

        admissions.delete(requestContext)

        if (!active || records.get(record.key) !== record) {
          return
        }

        releaseAdmission(record, records, normalized.maxKeys)
      })

      return () => {
        active = false
        installations -= 1

        for (const record of records.values()) {
          removeOwner(record, owner, 'Concurrency')
        }

        for (const record of admissions.values()) {
          releaseAdmission(record, records, normalized.maxKeys)
        }
        admissions.clear()
        if (installations === 0) records.clear()
      }
    }
  }
}

function releaseAdmission(
  record: ConcurrencyRecord,
  records: Map<string, ConcurrencyRecord>,
  maxKeys: number
): void {
  const next = shiftQueue(record)

  if (next) {
    next.resolve()
    return
  }

  record.active = Math.max(0, record.active - 1)
  if (record.active === 0) {
    touchRecord(records, record.key, record)
    trimRecords(records, maxKeys)
  }
}

function getRecord(
  records: Map<string, ConcurrencyRecord>,
  key: string,
  maxKeys: number
): ConcurrencyRecord {
  const existing = records.get(key)

  if (existing) {
    return existing
  }

  trimRecords(records, Math.max(0, maxKeys - 1))

  const record: ConcurrencyRecord = {
    key,
    active: 0,
    size: 0
  }

  records.set(key, record)
  return record
}

function touchRecord(
  records: Map<string, ConcurrencyRecord>,
  key: string,
  record: ConcurrencyRecord
): void {
  records.delete(key)
  records.set(key, record)
}

function trimRecords(
  records: Map<string, ConcurrencyRecord>,
  maxKeys: number
): void {
  if (records.size <= maxKeys) {
    return
  }

  for (const [key, record] of records) {
    if (records.size <= maxKeys) {
      return
    }

    if (record.active === 0 && record.size === 0) {
      records.delete(key)
    }
  }
}

function normalizeOptions(
  options: ConcurrencyPluginOptions
): NormalizedOptions {
  return {
    maxConcurrent: normalizeInteger(options.maxConcurrent, 10),
    maxQueue: normalizeInteger(options.maxQueue, 1000, 0),
    queueTimeout: normalizeDuration(options.queueTimeout, 30000),
    maxKeys: normalizeInteger(options.maxKeys, 1000),
    createKey: options.createKey ?? resolveRequestOrigin
  }
}
