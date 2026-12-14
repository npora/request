import { describe, expect, it, vi } from 'vitest'
import { authPlugin, createClient } from '../src'

const baseURL = 'https://example.test'
const unauthorized = () => Response.json({}, { status: 401 })

describe('concurrent session recovery', () => {
  it('coalesces 50 expired reads and replays only the 40 still waiting', async () => {
    const refresh = Promise.withResolvers<string>()
    const refreshToken = vi.fn(() => refresh.promise)
    const set = vi.fn()
    const initial: string[] = []
    const replayed: string[] = []
    const api = createClient({ baseURL, fetch: async (input, init) => {
      const path = new URL(String(input)).pathname
      const header = new Headers(init?.headers).get('authorization')
      if (header === 'Bearer expired') {
        initial.push(path)
        return unauthorized()
      }
      replayed.push(path)
      return Response.json({ path, header })
    } }).use(authPlugin({
      storage: { get: () => 'expired', set, remove() {} },
      refreshToken
    }))
    const controllers = Array.from({ length: 50 }, () => new AbortController())
    const paths = controllers.map((_, index) => '/items/' + index)
    const reads = controllers.map(({ signal }, index) => api.get(paths[index]!, { signal }))
    const cancelled = Promise.allSettled(reads.slice(0, 10))
    const survivors = Promise.all(reads.slice(10))
    await vi.waitFor(() => {
      expect(initial).toHaveLength(50)
      expect(refreshToken).toHaveBeenCalledOnce()
    })
    controllers.slice(0, 10).forEach(controller => controller.abort())
    try {
      for (const outcome of await cancelled) {
        expect(outcome).toMatchObject({ status: 'rejected', reason: { code: 'ABORT_ERROR' } })
      }
      expect(replayed).toEqual([])
    } finally {
      refresh.resolve('rotated')
    }
    await expect(survivors).resolves.toEqual(paths.slice(10).map(path => ({ path, header: 'Bearer rotated' })))
    expect(initial.sort()).toEqual([...paths].sort())
    expect(replayed.sort()).toEqual(paths.slice(10).sort())
    expect(refreshToken).toHaveBeenCalledOnce()
    expect(set).toHaveBeenCalledExactlyOnceWith('rotated')
  })

  it('isolates overlapping refreshes when switching users on the same client', async () => {
    let token = 'expired-A'
    const set = vi.fn((next: string) => { token = next })
    const storage = { get: () => token, set, remove() {} }
    const first = Promise.withResolvers<string>()
    const second = Promise.withResolvers<string>()
    const seen: (string | null)[] = []
    const api = createClient({ baseURL, fetch: async (_, init) => {
      const header = new Headers(init?.headers).get('authorization')
      seen.push(header)
      return header === 'Bearer fresh-B' ? Response.json({ owner: 'B' }) : unauthorized()
    } })
    const start = (refresh: Promise<string>) => {
      const entered = Promise.withResolvers<void>()
      api.use(authPlugin({ storage, refreshToken() { entered.resolve(); return refresh } }))
      return { entered: entered.promise, read: api.get('/me') }
    }
    const old = start(first.promise)
    await old.entered
    api.unuse('auth')
    token = 'expired-B'
    const current = start(second.promise)
    await current.entered
    second.resolve('fresh-B')
    await expect(current.read).resolves.toEqual({ owner: 'B' })
    first.resolve('fresh-A')
    await expect(old.read).rejects.toMatchObject({ code: 'HTTP_ERROR', status: 401 })
    expect(set).toHaveBeenCalledExactlyOnceWith('fresh-B')
    await expect(api.get('/me')).resolves.toEqual({ owner: 'B' })
    expect(seen).toEqual(['Bearer expired-A', 'Bearer expired-B', 'Bearer fresh-B', 'Bearer fresh-B'])
  })
})

describe('stream recovery boundaries', () => {
  it('resumes SSE at the previous id and stops when the resumed read is aborted', async () => {
    const controller = new AbortController()
    const cancel = vi.fn()
    const body = new ReadableStream<Uint8Array>({
      start(output) { output.enqueue(new TextEncoder().encode('id: 2\ndata: second\n\n')) },
      cancel
    })
    const headers = { 'content-type': 'text/event-stream' }
    const fetch = vi.fn()
      .mockResolvedValueOnce(new Response('id: 1\ndata: first\n\n', { headers }))
      .mockResolvedValueOnce(new Response(body, { headers }))
    const states: string[] = []
    const events = await createClient({ fetch }).sse('/events', {
      reconnect: { maxAttempts: 3, delay: 0 },
      signal: controller.signal,
      onStateChange: state => states.push(state)
    })
    const reader = events[Symbol.asyncIterator]()
    await expect(reader.next()).resolves.toMatchObject({ value: { id: '1', data: 'first' } })
    await expect(reader.next()).resolves.toMatchObject({ value: { id: '2', data: 'second' } })
    expect(new Headers(fetch.mock.calls[1]![1].headers).get('last-event-id')).toBe('1')
    const pending = reader.next()
    controller.abort()
    await expect(pending).rejects.toMatchObject({ code: 'ABORT_ERROR' })
    expect(fetch).toHaveBeenCalledTimes(2)
    expect(states).toEqual(['connecting', 'open', 'reconnecting', 'open', 'closed'])
    expect(cancel).toHaveBeenCalledOnce()
    expect(body.locked).toBe(false)
  })

  it('reports a malformed physical NDJSON line and discards buffered later rows', async () => {
    const cancel = vi.fn()
    const body = new ReadableStream<Uint8Array>({
      start(output) {
        const encode = new TextEncoder()
        output.enqueue(encode.encode('{"name":"你好"}\r'))
        output.enqueue(encode.encode('\n\r\n{"broken":}\n{"id":4}\n'))
      }, cancel
    })
    const api = createClient({ fetch: async () => new Response(body) })
    const rows = await api.ndjson('/rows')
    const reader = rows[Symbol.asyncIterator]()
    await expect(reader.next()).resolves.toEqual({ done: false, value: { name: '你好' } })
    await expect(reader.next()).rejects.toMatchObject({
      code: 'PARSER_ERROR', status: 200, message: expect.stringContaining('line 3')
    })
    await expect(reader.next()).resolves.toMatchObject({ done: true })
    expect(cancel).toHaveBeenCalledOnce()
    expect(body.locked).toBe(false)
  })
})
