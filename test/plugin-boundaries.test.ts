import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  authPlugin, cachePlugin, createClient, downloadPlugin, MockAdapter, rateLimitPlugin, uploadPlugin
} from '../src'
import { memoryCachePlugin } from '../src/plugins/memoryCachePlugin'

afterEach(() => vi.useRealTimers())

describe('cache identity across sessions', () => {
  it.each(['memory', 'full'])('isolates %s cache by account and ordered repeated query keys', async kind => {
    let token = 'A'
    let calls = 0
    const api = createClient({
      baseURL: 'https://example.test',
      fetchOptions: { credentials: 'omit' },
      fetch: async (_, init) => Response.json({
        call: ++calls, identity: new Headers(init?.headers).get('authorization')
      })
    }).use(kind === 'memory' ? memoryCachePlugin() : cachePlugin())
      .use(authPlugin({ token: () => token }))
    const extensions = kind === 'memory' ? { memoryCache: { enabled: true } } : { cache: { enabled: true } }
    const original = { extensions, query: { tag: ['a', 'b'], blank: null, skip: undefined } }
    const read = (tags: string) => api.get('/items', {
      extensions, searchParams: new URLSearchParams('blank=&' + tags)
    })
    await expect(api.get('/items', original)).resolves.toEqual({ call: 1, identity: 'Bearer A' })
    await expect(read('tag=a&tag=b')).resolves.toEqual({ call: 1, identity: 'Bearer A' })
    token = 'B'
    await expect(read('tag=a&tag=b')).resolves.toEqual({ call: 2, identity: 'Bearer B' })
    await expect(read('tag=b&tag=a')).resolves.toEqual({ call: 3, identity: 'Bearer B' })
    await expect(api.get('/items', original)).resolves.toEqual({ call: 2, identity: 'Bearer B' })
    expect(calls).toBe(3)
  })

  it('rejects invalid TTL before I/O without poisoning the memory cache', async () => {
    const fetch = vi.fn(async () => Response.json({ ok: true }))
    const api = createClient({ fetch, fetchOptions: { credentials: 'omit' } }).use(memoryCachePlugin())
    const read = (ttl: number) => api.get('/items', { extensions: { memoryCache: { enabled: true, ttl } } })
    await expect(read(-1)).rejects.toMatchObject({ code: 'CONFIG_ERROR' })
    expect(fetch).not.toHaveBeenCalled()
    await read(30000)
    await read(30000)
    expect(fetch).toHaveBeenCalledOnce()
  })
})

it('never queues zero-wait requests or lets one account consume another limit', async () => {
  vi.useFakeTimers()
  const fetch = vi.fn(async () => Response.json({ ok: true }))
  const limit = rateLimitPlugin({
    maxRequests: 1, interval: 100, queueTimeout: 0,
    createKey: config => new Headers(config.headers).get('x-scope')!
  })
  const api = createClient({ fetch }).use(limit)
  const read = (scope: string) => api.get('/list', { headers: { 'x-scope': scope } })
  await read('A')
  await expect(read('A')).rejects.toMatchObject({ code: 'RATE_LIMIT' })
  expect(limit.getState('A').queued).toBe(0)
  await read('B')
  await vi.advanceTimersByTimeAsync(100)
  await read('A')
  expect(fetch).toHaveBeenCalledTimes(3)
})

describe('transfer plugins with a custom adapter', () => {
  it('leaves JSON reads and writes alone and rejects a non-stream download', async () => {
    const adapter = new MockAdapter()
    adapter.onPut('/user').reply(200, { saved: true })
      .onGet('/user').reply(200, { id: 1 })
      .onGet('/file').reply(200, { invalid: true })
    const api = createClient({ adapter }).use(uploadPlugin()).use(downloadPlugin({ transport: 'fetch' }))
    await expect(api.put('/user', { json: { id: 1 } })).resolves.toEqual({ saved: true })
    await expect(api.get('/user')).resolves.toEqual({ id: 1 })
    const onProgress = vi.fn()
    await expect(api.get('/file', {
      extensions: { download: { output: 'stream', onProgress } }
    })).rejects.toMatchObject({ code: 'PARSER_ERROR', status: 200 })
    expect(onProgress).not.toHaveBeenCalled()
  })
})

describe('mock routing and recording', () => {
  it('consumes one-shot failures only for matching headers, query and method', async () => {
    const adapter = new MockAdapter()
    const matcher = { url: '/resource', query: { id: 1 }, headers: { 'x-scope': 'A' } }
    adapter.onHead(matcher).networkErrorOnce()
      .onHead('/resource').reply(204)
      .onOptions(matcher).timeoutOnce()
      .onOptions('/resource').reply(204)
    const api = createClient({ adapter })
    await api.head('/resource')
    await api.options('/resource', { query: matcher.query, headers: { 'x-scope': 'B' } })
    const options = { query: matcher.query, headers: matcher.headers }
    await expect(api.head('/resource', options)).rejects.toMatchObject({ code: 'NETWORK_ERROR' })
    await expect(api.options('/resource', options)).rejects.toMatchObject({ code: 'TIMEOUT_ERROR' })
    expect((await api.headResponse('/resource', options)).status).toBe(204)
    expect((await api.optionsResponse('/resource', options)).status).toBe(204)
  })

  it('skips invalid transformed headers without losing the original response', async () => {
    const source = new MockAdapter()
    source.onGet('/resource').reply(200, { ok: true })
    const adapter = new MockAdapter({ record: {
      adapter: source,
      transform(record) {
        Object.assign(record.response.headers, { 'x-invalid': 123 })
        return record
      }
    } })
    await expect(createClient({ adapter }).get('/resource')).resolves.toEqual({ ok: true })
    expect(adapter.recordingStats).toEqual({ recorded: 0, skipped: 1 })
    expect(adapter.recordings).toEqual([])
  })
})

it.each([
  ['Thu, 01 Jan 1970 00:01:02 GMT', true],
  ['Thu, 01 Jan 1970 00:00:01 GMT', false],
  ['invalid-date', false],
  ['9'.repeat(400), false]
] as const)('applies only a valid future Retry-After cooldown (%#)', async (header, delayed) => {
  vi.useFakeTimers()
  vi.setSystemTime(60_000)
  const fetch = vi.fn()
    .mockResolvedValueOnce(Response.json({}, { status: 429, headers: { 'retry-after': header } }))
    .mockResolvedValueOnce(Response.json({ recovered: true }))
  const limit = rateLimitPlugin({ maxRequests: 100, queueTimeout: 0 })
  const client = createClient({ baseURL: 'https://example.test', fetch }).use(limit)
  await expect(client.get('/items')).rejects.toMatchObject({ status: 429 })
  if (delayed) {
    expect(limit.getState('https://example.test').cooldownUntil).toBe(62_000)
    await vi.advanceTimersByTimeAsync(1999)
    await expect(client.get('/items')).rejects.toMatchObject({ code: 'RATE_LIMIT' })
    await vi.advanceTimersByTimeAsync(1)
  }
  await expect(client.get('/items')).resolves.toEqual({ recovered: true })
  expect(fetch).toHaveBeenCalledTimes(2)
})
