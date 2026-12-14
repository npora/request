import { afterEach, expect, it, vi } from 'vitest'
import { concurrencyPlugin, createClient, retryPlugin } from '../src'
import { offlinePlugin, type OfflinePluginOptions } from '../src/offline'

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

function setup(options: OfflinePluginOptions = {}) {
  vi.useFakeTimers()
  let online = false
  const target = new EventTarget()
  const add = vi.spyOn(target, 'addEventListener')
  const remove = vi.spyOn(target, 'removeEventListener')
  const fetch = vi.fn(async () => Response.json({ ok: true }))
  const plugin = offlinePlugin({ target, isOnline: () => online, ...options })
  const client = createClient({ baseURL: 'https://example.invalid', fetch }).use(plugin)
  const notify = (status = true) => {
    online = status
    target.dispatchEvent(new Event('online'))
  }
  return { client, plugin, notify, fetch, add, remove }
}

it('queues safe methods once before acquiring permits and detaches its shared listener', async () => {
  const { client, notify, fetch, add, remove } = setup()
  const permit = concurrencyPlugin({ maxConcurrent: 1 })
  client.use(permit)
  const calls = (['GET', 'HEAD', 'OPTIONS'] as const).map(method =>
    client.request({ url: '/data', method }))
  notify(false)
  expect(fetch).not.toHaveBeenCalled()
  expect(permit.getState('https://example.invalid')).toEqual({ active: 0, queued: 0 })
  expect(add).toHaveBeenCalledOnce()
  notify()
  notify()
  await Promise.all(calls)
  expect(fetch).toHaveBeenCalledTimes(3)
  expect(remove).toHaveBeenCalledOnce()
  expect(vi.getTimerCount()).toBe(0)
  await client.get('/now')
  expect(add).toHaveBeenCalledOnce()
  expect(fetch).toHaveBeenCalledTimes(4)
})

it.each(['POST', 'PATCH', 'DELETE', 'PUT', 'QUERY'] as const)('never queues or retries %s offline', async method => {
  const { client, notify, fetch, add } = setup()
  client.use(retryPlugin({ retries: 2, shouldRetry: () => true }))
  await expect(client.request({ method, url: '/write' })).rejects.toMatchObject({ code: 'NETWORK_ERROR' })
  notify()
  expect(add).not.toHaveBeenCalled()
  expect(fetch).not.toHaveBeenCalled()
})

it('bounds the queue, handles cancellation and allows another caller to take the slot', async () => {
  const { client, notify, fetch, remove } = setup({ maxQueue: 1 })
  const controller = new AbortController()
  const first = client.get('/first', { signal: controller.signal })
  await expect(client.get('/full')).rejects.toMatchObject({ code: 'CONCURRENCY_LIMIT' })
  controller.abort()
  await expect(first).rejects.toMatchObject({ code: 'ABORT_ERROR' })
  const next = client.get('/next')
  notify()
  await expect(next).resolves.toEqual({ ok: true })
  expect(remove).toHaveBeenCalledTimes(2)
  expect(fetch).toHaveBeenCalledOnce()
  expect(vi.getTimerCount()).toBe(0)
})

it.each([0, 20, 30000])('cleans up a %i ms waiting budget', async timeout => {
  const { client, notify, fetch, remove } = setup({ timeout })
  const result = client.get('/slow').catch(e => e)
  await vi.advanceTimersByTimeAsync(timeout)
  await expect(result).resolves.toMatchObject({ code: 'TIMEOUT_ERROR' })
  notify()
  expect(remove).toHaveBeenCalledTimes(timeout === 0 ? 0 : 1)
  expect(fetch).not.toHaveBeenCalled()
  expect(vi.getTimerCount()).toBe(0)
})

it('honors a shorter total timeout', async () => {
  const { client, notify, fetch, remove } = setup()
  const result = client.get('/slow', { totalTimeout: 10 }).catch(e => e)
  await vi.advanceTimersByTimeAsync(10)
  await expect(result).resolves.toMatchObject({ code: 'TIMEOUT_ERROR' })
  notify()
  expect(remove).toHaveBeenCalledOnce()
  expect(fetch).not.toHaveBeenCalled()
  expect(vi.getTimerCount()).toBe(0)
})

it('cleans up only the client that removes the plugin', async () => {
  const { client, plugin, notify, fetch } = setup()
  const second = createClient({ baseURL: 'https://example.invalid', fetch }).use(plugin)
  const a = client.get('/a')
  const b = second.get('/b')
  client.unuse('offline')
  await expect(a).rejects.toMatchObject({ code: 'ABORT_ERROR' })
  notify()
  await expect(b).resolves.toEqual({ ok: true })
  expect(fetch).toHaveBeenCalledOnce()
  expect(vi.getTimerCount()).toBe(0)
})

it('rechecks a missed online event after registration', async () => {
  const { client, fetch, remove } = setup({ isOnline: vi.fn().mockReturnValueOnce(false).mockReturnValue(true) })
  await client.get('/safe')
  expect(fetch).toHaveBeenCalledOnce()
  expect(remove).toHaveBeenCalledOnce()
  expect(vi.getTimerCount()).toBe(0)
})

it('cleans up status errors and subscription failures', async () => {
  const { client, add, remove, notify } = setup({
    isOnline: vi.fn().mockReturnValueOnce(false).mockReturnValueOnce(false).mockReturnValue(null)
  })
  const result = client.get('/safe')
  notify()
  await expect(result).rejects.toMatchObject({ code: 'CONFIG_ERROR' })
  expect(remove).toHaveBeenCalledOnce()
  expect(add).toHaveBeenCalledOnce()
  const broken = setup()
  broken.add.mockImplementationOnce(() => { throw Error('registration') })
  await expect(broken.client.get('/broken')).rejects.toMatchObject({ code: 'CONFIG_ERROR' })
  expect(broken.remove).toHaveBeenCalledOnce()
  expect(vi.getTimerCount()).toBe(0)
})

it.each([{ maxQueue: -1 }, { maxQueue: Infinity }, { timeout: -1 }, { timeout: 2 ** 31 }])(
  'rejects an invalid option %j', options => {
    expect(() => offlinePlugin(options)).toThrow('Invalid offline options')
  }
)

it('does not enroll a stale hook after an earlier async hook outlives the installation', async () => {
  const { client, add, fetch } = setup()
  let next!: () => void
  const gate = new Promise<void>(resolve => { next = resolve })
  client.use({
    name: 'async-before-offline',
    priority: 2000,
    install(ctx) { ctx.hooks.onRequest(() => gate) }
  })
  const result = client.get('/pending').catch(e => e)
  client.unuse('offline')
  next()
  await vi.runAllTimersAsync()
  await expect(result).resolves.toMatchObject({ code: 'ABORT_ERROR' })
  expect(add).not.toHaveBeenCalled()
  expect(fetch).not.toHaveBeenCalled()
})

it('checks native connectivity by default and passes through online requests', async () => {
  const fetch = vi.fn(async () => Response.json({}))
  const client = createClient({ baseURL: 'https://example.invalid', fetch }).use(offlinePlugin())
  await client.get('/now')
  expect(fetch).toHaveBeenCalledOnce()
})

it('cleans up a cancellation during signal listener registration', async () => {
  const { client, add } = setup()
  let aborted = false
  const signal = {
    get aborted() { return aborted },
    addEventListener(_type: string, listener: EventListener) {
      aborted = true
      listener(new Event('abort'))
    },
    removeEventListener() { throw Error('custom signal') }
  } as unknown as AbortSignal
  await expect(client.request({ url: '/read', signal })).rejects.toMatchObject({ code: 'ABORT_ERROR' })
  expect(add).not.toHaveBeenCalled()
  expect(vi.getTimerCount()).toBe(0)
})

it('clears a timer if its registration itself causes an abort', async () => {
  const { client, add } = setup()
  const controller = new AbortController()
  const later = setTimeout
  vi.spyOn(globalThis, 'setTimeout').mockImplementationOnce((fn, delay) => {
    controller.abort()
    return later(fn, delay)
  })
  await expect(client.get('/cancel', { signal: controller.signal })).rejects.toMatchObject({ code: 'ABORT_ERROR' })
  expect(add).not.toHaveBeenCalled()
  expect(vi.getTimerCount()).toBe(0)
})

it('releases all waiters during synchronous recovery and ignores later events', async () => {
  const { client, notify, add, remove, fetch } = setup()
  const controllers = Array.from({ length: 100 }, () => new AbortController())
  const requests = controllers.map(({ signal }, i) => client.get('/' + i, { signal }).catch(e => e))
  controllers.forEach((ctrl, i) => { if (i % 2 === 0) ctrl.abort() })
  expect(vi.getTimerCount()).toBe(50)
  notify()
  const results = await Promise.all(requests)
  expect(results.filter(r => r.code === 'ABORT_ERROR')).toHaveLength(50)
  expect(results.filter(r => r.ok)).toHaveLength(50)
  expect(add).toHaveBeenCalledOnce()
  expect(remove).toHaveBeenCalledOnce()
  expect(vi.getTimerCount()).toBe(0)
  notify()
  expect(fetch).toHaveBeenCalledTimes(50)
})

it('handles an immediate online event during listener setup', async () => {
  const { client, notify, add, remove } = setup()
  add.mockImplementationOnce((_type, fn) => {
    notify()
    if (typeof fn === 'function') fn(new Event('online'))
  })
  remove.mockImplementationOnce(() => { throw Error('target cleanup') })
  await expect(client.get('/read')).resolves.toEqual({ ok: true })
  expect(vi.getTimerCount()).toBe(0)
})
