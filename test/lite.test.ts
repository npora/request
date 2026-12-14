import { afterEach, expect, it, vi } from 'vitest'
import { requestJSON } from '../src/lite'

afterEach(() => { vi.unstubAllGlobals() })

it('sends JSON with merged headers and handles empty responses', async () => {
  const send = vi.fn<typeof fetch>().mockResolvedValueOnce(new Response('{"ok":true}'))
    .mockResolvedValueOnce(new Response(null, { status: 204 }))
  vi.stubGlobal('fetch', send)
  expect(await requestJSON('/api', { method: 'POST', json: false, headers: { 'x-test': 'test' } })).toEqual({ ok: true })
  const init = send.mock.calls[0]![1]!
  expect(init.body).toBe('false')
  expect(new Headers(init.headers).get('content-type')).toBe('application/json')
  expect(new Headers(init.headers).get('x-test')).toBe('test')
  expect(await requestJSON('/api')).toBeUndefined()
})

it('classifies failures, limits decoded bytes and releases HTTP error bodies', async () => {
  const cancel = vi.fn()
  const send = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(new Response(new ReadableStream({ cancel }), { status: 422 }))
    .mockResolvedValueOnce(new Response('oops'))
    .mockResolvedValueOnce(new Response('"你好"', { headers: { 'content-encoding': 'gzip' } }))
    .mockRejectedValueOnce(new TypeError('offline'))
  vi.stubGlobal('fetch', send)
  await expect(requestJSON('/', { json: {} })).rejects.toMatchObject({ code: 'CONFIG_ERROR' })
  await expect(requestJSON('/')).rejects.toMatchObject({ code: 'HTTP_ERROR', status: 422 })
  expect(cancel).toHaveBeenCalledOnce()
  await expect(requestJSON('/')).rejects.toMatchObject({ code: 'PARSER_ERROR' })
  await expect(requestJSON('/', { maxResponseSize: 5 })).rejects.toMatchObject({ code: 'RESPONSE_TOO_LARGE' })
  await expect(requestJSON('/')).rejects.toMatchObject({ code: 'NETWORK_ERROR' })
  expect(send).toHaveBeenCalledTimes(4)
})

it('distinguishes external cancellation from timeout', async () => {
  const send = vi.fn<typeof fetch>((_, init) => new Promise((_, reject) => {
    init!.signal!.addEventListener('abort', () => reject(init!.signal!.reason))
  }))
  vi.stubGlobal('fetch', send)
  await expect(requestJSON('/', { signal: AbortSignal.abort() })).rejects.toMatchObject({ code: 'ABORT_ERROR' })
  expect(send).not.toHaveBeenCalled()
  await expect(requestJSON('/', { timeout: 10 })).rejects.toMatchObject({ code: 'TIMEOUT_ERROR' })
})
