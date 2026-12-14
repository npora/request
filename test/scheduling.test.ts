import { afterEach, describe, expect, it, vi } from 'vitest'
import { concurrencyPlugin, createClient, rateLimitPlugin } from '../src'

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe.each(['rateLimit', 'concurrency'] as const)('%s priorities', kind => {
  function setup() {
    vi.useFakeTimers()
    const plugin = kind === 'concurrency'
      ? concurrencyPlugin({ maxConcurrent: 1 })
      : rateLimitPlugin({ maxRequests: 1, interval: 10 })
    const started: string[] = []
    const client = createClient({
      baseURL: 'https://example.invalid',
      async fetch(url) {
        started.push(new URL(String(url)).pathname)
        await new Promise(resolve => setTimeout(resolve, 5))
        return Response.json({})
      }
    }).use(plugin)
    function run(path: string, priority?: 'low' | 'normal' | 'high', signal?: AbortSignal) {
      return client.get(path, { signal, extensions: { [kind]: { priority } } })
    }
    return { started, run, plugin }
  }

  it('orders only waiting requests by priority and retains FIFO within each lane', async () => {
    const { started, run, plugin } = setup()
    const calls = [
      run('/active', 'low'), run('/low1', 'low'), run('/normal1'), run('/high1', 'high'),
      run('/normal2', 'normal'), run('/high2', 'high'), run('/low2', 'low')
    ]
    await vi.runAllTimersAsync()
    await Promise.all(calls)
    expect(started).toEqual(['/active', '/high1', '/high2', '/normal1', '/normal2', '/low1', '/low2'])
    expect(plugin.getState('https://example.invalid').queued).toBe(0)
    expect(vi.getTimerCount()).toBe(0)
  })

  it.each(['low', 'normal', 'high'] as const)('unlinks a cancelled %s tail before another admission', async priority => {
    const { started, run } = setup()
    const controller = new AbortController()
    const first = run('/active')
    const firstInLane = run('/first', priority)
    const removed = run('/removed', priority, controller.signal).catch(error => error)
    const other = run('/background', 'low')
    await vi.advanceTimersByTimeAsync(0)
    controller.abort()
    await expect(removed).resolves.toMatchObject({ code: 'ABORT_ERROR' })
    const next = run('/next', priority)
    await vi.runAllTimersAsync()
    await Promise.all([first, firstInLane, next, other])
    expect(started).toEqual(priority === 'low'
      ? ['/active', '/first', '/background', '/next']
      : ['/active', '/first', '/next', '/background'])
    expect(vi.getTimerCount()).toBe(0)
  })

  it('rejects invalid priorities before spending capacity', async () => {
    const { started, run } = setup()
    const invalid = run('/invalid', 'urgent' as 'high').catch(error => error)
    await vi.runAllTimersAsync()
    await expect(invalid).resolves.toMatchObject({ code: 'CONFIG_ERROR' })
    expect(started).toEqual([])
  })
})

it.each(['concurrency', 'rate-limit'])('does not run a stale %s hook after removal', async kind => {
  vi.useFakeTimers()
  let next!: () => void
  const gate = new Promise<void>(resolve => { next = resolve })
  const fetch = vi.fn(async () => Response.json({}))
  const plugin = kind === 'concurrency' ? concurrencyPlugin() : rateLimitPlugin()
  const client = createClient({ baseURL: 'https://example.invalid', fetch }).use(plugin)
  client.use({
    name: 'async-before-queue',
    priority: 2000,
    install(ctx) {
      if (kind === 'concurrency') ctx.hooks.onRequest(() => gate)
      else ctx.hooks.onTransport(() => gate)
    }
  })
  const result = client.get('/pending').catch(e => e)
  client.unuse(kind)
  next()
  await vi.runAllTimersAsync()
  await expect(result).resolves.toMatchObject({ code: 'ABORT_ERROR' })
  expect(fetch).not.toHaveBeenCalled()
})

it('rolls over a full timestamp buffer without losing requests in the next window', async () => {
  vi.useFakeTimers()
  vi.setSystemTime(0)
  const plugin = rateLimitPlugin({ maxRequests: 1024, interval: 10, createKey: () => ' ' })
  const client = createClient({ baseURL: 'https://example.invalid', fetch: async () => Response.json({}) }).use(plugin)
  await Promise.all(Array.from({ length: 1024 }, () => client.get('/read')))
  expect(plugin.getState('default')).toMatchObject({ remaining: 0, resetAt: 10 })
  const next = client.get('/read')
  await vi.advanceTimersByTimeAsync(10)
  await next
  expect(plugin.getState('default')).toEqual({ queued: 0, remaining: 1023, resetAt: 20 })
})

it.each(['concurrency', 'rate-limit'])('does not leak a %s queue entry when a timer registration aborts', async kind => {
  vi.useFakeTimers()
  const controller = new AbortController()
  const plugin = kind === 'concurrency'
    ? concurrencyPlugin({ maxConcurrent: 1 })
    : rateLimitPlugin({ maxRequests: 1 })
  const client = createClient({ baseURL: 'https://example.invalid', fetch: async () => Response.json({}) }).use(plugin)
  const first = client.get('/active')
  const later = setTimeout
  vi.spyOn(globalThis, 'setTimeout').mockImplementationOnce((fn, delay) => {
    controller.abort()
    return later(fn, delay)
  })
  const second = client.get('/pending', { signal: controller.signal })
  await expect(second).rejects.toMatchObject({ code: 'ABORT_ERROR' })
  await first
  expect(plugin.getState('https://example.invalid').queued).toBe(0)
  expect(vi.getTimerCount()).toBe(0)
})
