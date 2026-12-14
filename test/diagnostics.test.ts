import { expect, it, vi } from 'vitest'
import { createClient } from '../src/core-entry'
import { diagnosticsPlugin } from '../src/diagnostics'
import { memoryCachePlugin } from '../src/plugins/memoryCachePlugin'
import { retryPlugin } from '../src/plugins/retryPlugin'

it('reports one final event across retries without retaining URL, headers or payload', async () => {
  const log = vi.fn()
  const fetch = vi.fn().mockResolvedValueOnce(new Response(null, { status: 503 }))
    .mockResolvedValueOnce(Response.json({ text: 'hidden' }))
  const api = createClient({ fetch }).use(diagnosticsPlugin(log)).use(retryPlugin({ retries: 1, delay: 0 }))
  await api.get('/hidden?key=hidden', { headers: { authorization: 'hidden' } })
  expect(log).toHaveBeenCalledTimes(1)
  expect(log).toHaveBeenCalledWith(expect.objectContaining({ status: 200, retries: 1, method: 'GET', errorCode: undefined }))
  expect(JSON.stringify(log.mock.calls)).not.toContain('hidden')
  api.unuse('diagnostics')
  await api.get('/after').catch(() => {})
  expect(log).toHaveBeenCalledTimes(1)
})

it('distinguishes cache hits', async () => {
  const log = vi.fn()
  const api = createClient({ fetch: async () => Response.json({ ok: true }) })
    .use(memoryCachePlugin()).use(diagnosticsPlugin(log))
  for (let i = 0; i < 2; i++) await api.get('https://example.invalid/catalog', {
    fetchOptions: { credentials: 'omit' }, extensions: { memoryCache: { enabled: true } }
  })
  expect(log.mock.calls.map(([event]) => event.cacheHit)).toEqual([false, true])
})

it('preserves failures even when observers reject', async () => {
  const log = vi.fn(async () => { throw Error('ignored') })
  const api = createClient({ fetch: async () => new Response(null, { status: 409 }) })
    .use(diagnosticsPlugin(log))
  await expect(api.post('/save')).rejects.toMatchObject({ status: 409 })
  expect(log).toHaveBeenCalledWith(expect.objectContaining({ status: 409, errorCode: 'HTTP_ERROR' }))
})

it('does not await a stuck exporter', async () => {
  const api = createClient({ fetch: async () => Response.json(1) })
    .use(diagnosticsPlugin(() => new Promise(() => {})))
  await expect(api.get('/')).resolves.toBe(1)
})

it('observes the final asynchronous error mapping without exposing application data', async () => {
  const log = vi.fn()
  const appError = new Error('private backend detail')
  const api = createClient({ fetch: async () => new Response(null, { status: 400 }) })
    .use(diagnosticsPlugin(log))
  api.interceptors.error.use(async () => appError)
  await expect(api.get('/')).rejects.toBe(appError)
  expect(log).toHaveBeenCalledTimes(1)
  expect(log).toHaveBeenCalledWith(expect.objectContaining({ errorCode: 'UNKNOWN' }))
  expect(JSON.stringify(log.mock.calls)).not.toContain(appError.message)
})

it('retains the outcome when an observer throws synchronously', async () => {
  const api = createClient({ fetch: async () => Response.json(42) })
    .use(diagnosticsPlugin(() => { throw new Error('export failed') }))
  await expect(api.get('/')).resolves.toBe(42)
})

it.each(['request', 'transport'])('waits for a throwing async interceptor after %s failure', async stage => {
  const seen: string[] = []
  const api = createClient({ fetch: async () => new Response(null, { status: 500 }) })
    .use(diagnosticsPlugin(event => { seen.push(event.errorCode!) }))
  if (stage === 'request') api.interceptors.request.use(() => { throw new Error('setup') })
  api.interceptors.error.use(async () => {
    await Promise.resolve()
    seen.push('mapped')
    throw new Error('mapped')
  })
  await expect(api.get('/')).rejects.toThrow('mapped')
  expect(seen).toEqual(['mapped', 'UNKNOWN'])
})
