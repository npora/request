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

it('preserves parser status and invalid option causes', async () => {
  const send = vi.fn<typeof fetch>().mockResolvedValueOnce(new Response('{', { status: 201 }))
  vi.stubGlobal('fetch', send)
  await expect(requestJSON('/')).rejects.toMatchObject({
    code: 'PARSER_ERROR', status: 201, cause: expect.any(SyntaxError)
  })
  const broken = new AbortController().signal
  const failure = new Error('listener setup failed')
  vi.spyOn(broken, 'addEventListener').mockImplementation(() => { throw failure })
  await expect(requestJSON('/', { timeout: 20, signal: broken })).rejects.toMatchObject({
    code: 'CONFIG_ERROR', cause: failure
  })
  for (const options of [{ timeout: -1 }, { timeout: 2147483648 }, { maxResponseSize: 0.5 },
    { method: 'POST' as const, json: 1n }]) {
    await expect(requestJSON('/', options)).rejects.toMatchObject({ code: 'CONFIG_ERROR' })
  }
  expect(send).toHaveBeenCalledOnce()
})

it('retains explicit headers and status when cancelling an error body rejects', async () => {
  const send = vi.fn<typeof fetch>().mockResolvedValueOnce(new Response(''))
    .mockResolvedValueOnce(new Response(new ReadableStream({
      cancel() { return Promise.reject(new Error('cleanup')) }
    }), { status: 503 }))
  vi.stubGlobal('fetch', send)
  const headers = { accept: 'application/problem+json', 'content-type': 'application/custom+json' }
  await expect(requestJSON('/', { method: 'PATCH', json: null, headers })).resolves.toBeUndefined()
  expect(send.mock.calls[0]![1]!.body).toBe('null')
  expect(Object.fromEntries(new Headers(send.mock.calls[0]![1]!.headers))).toEqual(headers)
  await expect(requestJSON('/')).rejects.toMatchObject({ code: 'HTTP_ERROR', status: 503 })
})

it('propagates in-flight aborts and removes the timeout listener', async () => {
  const controller = new AbortController()
  const remove = vi.spyOn(controller.signal, 'removeEventListener')
  vi.stubGlobal('fetch', vi.fn<typeof fetch>((_, init) => new Promise((_, reject) => {
    init!.signal!.addEventListener('abort', () => reject(init!.signal!.reason))
  })))
  const task = requestJSON('/', { signal: controller.signal, timeout: 500 })
  controller.abort()
  await expect(task).rejects.toMatchObject({ code: 'ABORT_ERROR' })
  expect(remove).toHaveBeenCalledWith('abort', expect.any(Function))
})

it.each([null, false, 'GET', [], { method: 'PUTT' }, { method: 'QUERY' }, { method: ['GET'] }])(
  'rejects invalid JavaScript options before dispatch (%j)', async options => {
    const fetch = vi.fn()
    vi.stubGlobal('fetch', fetch)
    await expect(requestJSON('/', options as never)).rejects.toMatchObject({
      code: 'CONFIG_ERROR', cause: expect.any(TypeError)
    })
    expect(fetch).not.toHaveBeenCalled()
  }
)

it('reads the response limit only once before installing a timeout', async () => {
  const read = vi.fn().mockReturnValueOnce(10).mockImplementation(() => { throw Error('second read') })
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({})))
  await expect(requestJSON('/', { get maxResponseSize() { return read() }, timeout: 300 }))
    .resolves.toEqual({})
  expect(read).toHaveBeenCalledOnce()
})
