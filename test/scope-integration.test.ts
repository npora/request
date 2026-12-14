import { expect, it, vi } from 'vitest'
import { concurrencyPlugin, createClient, retryPlugin } from '../src'
import { diagnosticsPlugin, type RequestDiagnostic } from '../src/diagnostics'
import { offlinePlugin } from '../src/offline'
import { createRequestScope } from '../src/scope'

it('discards an old route offline, then retries only the new route after reconnect', async () => {
  const target = new EventTarget()
  let online = false
  const log: RequestDiagnostic[] = []
  const fetch = vi.fn()
    .mockResolvedValueOnce(new Response(null, { status: 503 }))
    .mockResolvedValueOnce(Response.json({ id: 2 }))
  const api = createClient({ fetch, baseURL: 'https://example.invalid' })
    .use(diagnosticsPlugin(event => { log.push(event) }))
    .use(offlinePlugin({ target, isOnline: () => online }))
    .use(concurrencyPlugin({ maxConcurrent: 1 }))
    .use(retryPlugin({ retries: 1, delay: 0 }))
  const old = createRequestScope()
  const current = createRequestScope()
  const queued = vi.spyOn(target, 'addEventListener')
  const previous = old.run(signal => api.get('/old', { signal })).catch(error => error)
  await vi.waitFor(() => expect(queued).toHaveBeenCalledTimes(1))
  old.abort()
  await expect(previous).resolves.toMatchObject({ code: 'ABORT_ERROR' })
  const next = current.run(signal => api.get('/new', { signal }))
  await vi.waitFor(() => expect(queued).toHaveBeenCalledTimes(2))
  expect(fetch).not.toHaveBeenCalled()
  online = true
  target.dispatchEvent(new Event('online'))
  await expect(next).resolves.toEqual({ id: 2 })
  expect(fetch.mock.calls.map(([url]) => new URL(String(url)).pathname)).toEqual(['/new', '/new'])
  expect(log.map(e => [e.errorCode, e.retries])).toEqual([['ABORT_ERROR', 0], [undefined, 1]])
})

it('does not dispatch offline writes even when retries are enabled', async () => {
  const fetch = vi.fn()
  const api = createClient({ fetch }).use(offlinePlugin({ isOnline: () => false }))
    .use(retryPlugin({ retries: 3, delay: 0 }))
  const scope = createRequestScope()
  await expect(scope.run(signal => api.post('/save', { signal }))).rejects.toMatchObject({ code: 'NETWORK_ERROR' })
  expect(fetch).not.toHaveBeenCalled()
})

it('only lets plugins eject their own interceptors and cleans up after a throwing disposer', async () => {
  const api = createClient({ fetch: async () => Response.json(1) })
  const app = vi.fn(value => value)
  const owned = vi.fn(value => value)
  const settled = vi.fn()
  const id = api.interceptors.request.use(app)
  api.use({
    name: 'temporary',
    install({ interceptors, hooks }) {
      const ownId = interceptors.request.use(owned)
      interceptors.request.eject(id)
      interceptors.request.eject(ownId)
      const dispose = hooks.onSettled(settled)
      dispose()
      return () => { throw new Error('cleanup failed') }
    }
  })
  await api.get('/before')
  expect(() => api.unuse('temporary')).toThrow('cleanup failed')
  expect(api.hasPlugin('temporary')).toBe(false)
  await api.get('/after')
  expect(app).toHaveBeenCalledTimes(2)
  expect(owned).not.toHaveBeenCalled()
  expect(settled).not.toHaveBeenCalled()
})

it('rejects direct plugin conflicts before installing any new hooks', () => {
  const api = createClient().use(diagnosticsPlugin(() => {}))
  const install = vi.fn()
  expect(() => api.use({ name: 'other', conflicts: ['diagnostics'], install }))
    .toThrow('conflicts with "diagnostics"')
  expect(install).not.toHaveBeenCalled()
})
