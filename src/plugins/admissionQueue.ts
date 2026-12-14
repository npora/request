import { isRequestError, RequestError } from '../errors'
import type { RequestConfig } from '../types'
import type { ConcurrencyOptions } from '../types/extensions'
import { MAX_TIMER_DELAY } from '../utils/maxTimerDelay'

type Priority = NonNullable<ConcurrencyOptions['priority']>
type Policy = 'Concurrency' | 'Rate limit'

interface QueueEntry {
  priority: Priority
  owner: object
  config: RequestConfig
  prev?: QueueEntry
  next?: QueueEntry
  linked: boolean
  resolve(): void
  reject(error: unknown): void
}

/** One linked list per key. Each lane has a tail so insertion and cancellation are O(1). */
export interface AdmissionQueue {
  head?: QueueEntry
  highTail?: QueueEntry
  normalTail?: QueueEntry
  tail?: QueueEntry
  size: number
  timer?: ReturnType<typeof setTimeout>
}

export function checkPriority(priority: Priority | undefined, config: RequestConfig): void {
  if (priority !== undefined && priority !== 'normal' && priority !== 'high' && priority !== 'low') {
    throw new RequestError('Invalid queue priority', { code: 'CONFIG_ERROR', config })
  }
}

function insert(queue: AdmissionQueue, entry: QueueEntry): void {
  const { priority } = entry
  const prev = priority === 'low' ? queue.tail
    : priority === 'high' ? queue.highTail : queue.normalTail ?? queue.highTail
  const next = prev ? prev.next : queue.head

  if (prev) prev.next = entry
  else queue.head = entry
  if (next) next.prev = entry
  else queue.tail = entry
  if (priority === 'high') queue.highTail = entry
  if (priority === 'normal') queue.normalTail = entry
  entry.prev = prev
  entry.next = next
  entry.linked = true
  queue.size++
}

function unlink(queue: AdmissionQueue, entry: QueueEntry): void {
  if (!entry.linked) return

  const { prev, next } = entry
  if (prev) prev.next = next
  else queue.head = next
  if (next) next.prev = prev
  else queue.tail = prev
  if (queue.highTail === entry) queue.highTail = prev
  if (queue.normalTail === entry) {
    queue.normalTail = prev?.priority === 'normal' ? prev : undefined
  }
  entry.prev = entry.next = undefined
  entry.linked = false
  if (--queue.size === 0) clearRecordTimer(queue)
}

export function clearRecordTimer(record: AdmissionQueue): void {
  if (record.timer !== undefined) {
    clearTimeout(record.timer)
    record.timer = undefined
  }
}

export function shiftQueue(queue: AdmissionQueue): QueueEntry | undefined {
  const entry = queue.head
  if (entry) unlink(queue, entry)
  return entry
}

export function removeOwner(queue: AdmissionQueue, owner: object, policy: Policy): void {
  let entry = queue.head
  while (entry) {
    const next = entry.next
    if (entry.owner === owner) entry.reject(removed(policy, entry.config))
    entry = next
  }
}

export function removed(policy: Policy, config: RequestConfig): RequestError {
  return new RequestError(policy + ' plugin removed while request was queued', {
    code: 'ABORT_ERROR', config
  })
}

export function aborted(policy: Policy, config: RequestConfig): RequestError {
  const reason = config.signal?.reason
  return isRequestError(reason) ? reason : new RequestError(
    'Request aborted while waiting for ' + policy.toLowerCase() + ' permit',
    { code: 'ABORT_ERROR', config, cause: reason }
  )
}

export function limited(policy: Policy, config: RequestConfig, full = true): RequestError {
  return new RequestError(policy + (full ? ' queue is full' : ' queue wait timed out'), {
    code: policy === 'Concurrency' ? 'CONCURRENCY_LIMIT' : 'RATE_LIMIT', config
  })
}

export function enqueue(
  queue: AdmissionQueue,
  config: RequestConfig,
  policy: Policy,
  owner: object,
  timeout: number,
  priority: Priority = 'normal',
  onAdmitted?: () => void,
  onQueued?: () => void
): Promise<void> {
  const signal = config.signal
  if (signal?.aborted) return Promise.reject(aborted(policy, config))
  if (timeout <= 0) return Promise.reject(limited(policy, config, false))

  return new Promise((resolve, reject) => {
    let timer: ReturnType<typeof setTimeout> | undefined
    let settled = false
    const cleanup = () => {
      settled = true
      if (timer !== undefined) clearTimeout(timer)
      try {
        signal?.removeEventListener('abort', onAbort)
      } catch {
        // A custom signal must not retain a queue entry on cleanup failure.
      }
    }
    const onAbort = () => entry.reject(aborted(policy, config))
    const entry: QueueEntry = {
      owner, config, priority, linked: false,
      resolve() {
        if (settled) return
        cleanup()
        onAdmitted?.()
        resolve()
      },
      reject(error) {
        if (settled) return
        unlink(queue, entry)
        cleanup()
        reject(error)
      }
    }
    try {
      signal?.addEventListener('abort', onAbort, { once: true })
      if (signal?.aborted) onAbort()
      if (settled) return
      if (Number.isFinite(timeout)) {
        timer = setTimeout(() => entry.reject(limited(policy, config, false)), timeout)
        if (settled) {
          clearTimeout(timer)
          return
        }
      }
      insert(queue, entry)
      onQueued?.()
    } catch (error) {
      entry.reject(error)
    }
  })
}

export function normalizeInteger(value: number | undefined, fallback: number, minimum = 1): number {
  return value === undefined || !Number.isFinite(value)
    ? fallback : Math.max(minimum, Math.floor(value))
}

export function normalizeDuration(value: number | undefined, fallback: number): number {
  if (value === undefined) return fallback
  if (!Number.isFinite(value)) return value > 0 ? Number.POSITIVE_INFINITY : 0
  return Math.min(Math.max(0, value), MAX_TIMER_DELAY)
}

export function normalizeKey(key: string): string {
  return String(key).trim() || 'default'
}
