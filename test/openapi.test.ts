import { describe, expect, it, vi } from 'vitest'
import { createOpenAPIClient } from '../src/openapi'
import { createClient } from '../src/client'
import { retryPlugin } from '../src/plugins/retryPlugin'

type Json<T> = { content: { 'application/json': T } }
type Paths = {
  '/users/{id}': {
    get: {
      parameters: { path: { id: string }, query?: { archived: boolean }, header?: { version: number } }
      responses: { 200: Json<{ name: string }>, 404: Json<{ message: string }> }
    }
  }
  '/users': {
    post: { requestBody: Json<{ name: string }>, responses: { 201: Json<{ id: number }> } }
    delete: { responses: { 204: { content?: never } } }
  }
}

const params = { path: { id: 'a/b#?' }, query: { archived: false }, header: { version: 2 } }

describe('OpenAPI client', () => {
  it('encodes path parameters and passes headers, query and schema through core', async () => {
    const fetch = vi.fn(async (_url: unknown, _init?: RequestInit) => Response.json({ name: 'Ada' }))
    const api = createOpenAPIClient<Paths>({ baseURL: 'https://example.test/v1', fetch })
    const result = await api.get('/users/{id}', {
      params, headers: { locale: 'en' },
      schema: { '~standard': {
        vendor: 'tests', version: 1,
        validate: value => ({ value: (value as { name: string }).name })
      } }
    })
    expect(result).toBe('Ada')
    const [url, init] = fetch.mock.calls[0]!
    expect(String(url)).toBe('https://example.test/v1/users/a%2Fb%23%3F?archived=false')
    const headers = new Headers(init?.headers)
    expect(headers.get('version')).toBe('2')
    expect(headers.get('locale')).toBe('en')
  })

  it('sends JSON and handles bodyless responses', async () => {
    const fetch = vi.fn(async (_url: unknown, init?: RequestInit) =>
      init?.method === 'POST' ? Response.json({ id: 1 }, { status: 201 }) : new Response(null, { status: 204 }))
    const api = createOpenAPIClient<Paths>({ fetch })
    const body = { name: 'A' }
    await expect(api.post('/users', { body })).resolves.toEqual({ id: 1 })
    expect(fetch.mock.calls[0]![1]?.body).toBe(JSON.stringify(body))
    await expect(api.delete('/users')).resolves.toBeUndefined()
  })

  it('clears inherited bodies and applies the JSON operation status policy', async () => {
    const fetch = vi.fn(async (_url: unknown, _init?: RequestInit) =>
      Response.json({ message: 'missing' }, { status: 404 }))
    const client = createClient({ fetch, form: { stale: true }, validateStatus: () => true })
    const api = createOpenAPIClient<Paths>({ client })
    await expect(api.get('/users/{id}', { params })).rejects.toMatchObject({ code: 'HTTP_ERROR' })
    await expect(api.response.get('/users/{id}', { params, maxErrorResponseSize: 1 }))
      .resolves.toMatchObject({ status: 404, data: undefined })
    await api.response.delete('/users')
    expect(fetch.mock.calls[2]![1]?.body).toBeUndefined()
  })

  it('retains plugin retries and lets callers inspect the final HTTP error', async () => {
    const fetch = vi.fn()
      .mockResolvedValueOnce(Response.json({}, { status: 503 }))
      .mockImplementation(async () => Response.json({ message: 'missing' }, { status: 404 }))
    const client = createClient({ fetch }).use(retryPlugin({ retries: 1, delay: 0 }))
    const api = createOpenAPIClient<Paths>({ client })
    await expect(api.response.get('/users/{id}', { params })).resolves.toMatchObject({
      status: 404, data: { message: 'missing' }
    })
    expect(fetch).toHaveBeenCalledTimes(2)
    await expect(api.get('/users/{id}', { params })).rejects.toMatchObject({ code: 'HTTP_ERROR' })
    const signal = AbortSignal.abort()
    await expect(api.response.get('/users/{id}', { params, signal })).rejects.toMatchObject({ code: 'ABORT_ERROR' })
  })

  it('prevents invalid templates and unsupported serialization', async () => {
    const fetch = vi.fn()
    const api = createOpenAPIClient<Paths>({ fetch })
    for (const path of ['//example.test', 'https://example.test', '/{missing}', '/%2e.', '/bad{']) {
      await expect(api.get(path as '/users/{id}', { params }))
        .rejects.toMatchObject({ code: 'CONFIG_ERROR' })
    }
    for (const invalid of [{ cookie: {} }, { query: { nested: {} } }]) {
      await expect(api.get('/users/{id}', { params: { ...params, ...invalid } as typeof params }))
        .rejects.toMatchObject({ code: 'CONFIG_ERROR' })
    }
    expect(fetch).not.toHaveBeenCalled()
  })

  it.each(['.', '..', undefined])('rejects invalid path values before dispatch (%s)', async id => {
    const fetch = vi.fn()
    const api = createOpenAPIClient<Paths>({ fetch })
    await expect(api.get('/users/{id}', { params: { path: { id: id! } } }))
      .rejects.toMatchObject({ code: 'CONFIG_ERROR' })
    expect(fetch).not.toHaveBeenCalled()
  })
})
