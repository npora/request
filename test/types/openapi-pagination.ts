import { requestJSON } from '@npora/request/lite'
import { createOpenAPIClient } from '@npora/request/openapi'
import { paginate } from '@npora/request/pagination'

type Json<T> = { content: { 'application/json': T } }
interface Paths {
  '/users/{id}': {
    parameters: { query?: never, header?: never, path?: never, cookie?: never }
    get: {
      parameters: { query?: { role: string }, path: { id: number }, header?: never, cookie?: never }
      requestBody?: never
      responses: { 200: Json<{ name: string }>, 404: Json<{ error: string }> }
    }
    post?: never
  }
  '/users': {
    get: {
      parameters: { query?: { limit: number }, path?: never, header?: never, cookie?: never }
      responses: { '200': Json<string[]> }
    }
    post: { requestBody: Json<{ name: string }>, responses: { 201: Json<{ id: number }> } }
    delete: { responses: { 204: { content?: never } } }
  }
}

const api = createOpenAPIClient<Paths>({ baseURL: '/api' })
const params = { path: { id: 1 } }
const list: Promise<string[]> = api.get('/users')
const user: Promise<{ name: string }> = api.get('/users/{id}', { params })
const made: Promise<{ id: number }> = api.post('/users', { body: { name: 'A' } })
const deleted: Promise<undefined> = api.delete('/users')
void [list, user, made, deleted]
void api.response.get('/users/{id}', { params }).then(response => {
  if (response.status === 200) return response.data.name
  return response.data?.error
})
// @ts-expect-error missing path parameter
api.get('/users/{id}')
// @ts-expect-error wrong path type
api.get('/users/{id}', { params: { path: { id: 'x' } } })
// @ts-expect-error path does not support POST
api.post('/users/{id}', { body: { name: 'A' } })
// @ts-expect-error unknown path
api.get('/unknown')
// @ts-expect-error required body
api.post('/users')
// @ts-expect-error wrong body
api.post('/users', { body: { name: 1 } })
// @ts-expect-error GET does not allow a body
api.get('/users/{id}', { params, body: 42 })
// @ts-expect-error wrong query
api.get('/users', { params: { query: { limit: 'x' } } })

interface Page { rows: string[], next?: string }
const pages: AsyncIterable<string[]> = paginate<Page, string, string[]>(api.client, '/users', {
  initialPage: null, getItems: page => page.rows, getNextPage: page => page.next
})
void pages
// @ts-expect-error a string cursor cannot have a numeric initial value
paginate<Page, string>(api.client, '/users', { initialPage: 1, getNextPage: page => page.next })

const inherited = createOpenAPIClient<{
  '/pages/{page}': {
    parameters: { path: { page: number } }
    get: {
      parameters: { path?: never, query?: { size: number } }
      responses: { default: Json<{ ok: boolean }> }
    }
  }
}>()
// @ts-expect-error path-level parameter is required
inherited.get('/pages/{page}')
const result: Promise<{ ok: boolean }> = inherited.get('/pages/{page}', { params: { path: { page: 1 } } })
void result

// Operation-level declarations replace matching path-level parameters only.
const scoped = createOpenAPIClient<{
  '/scoped': {
    parameters: { query: { locale: string, limit: string } }
    get: {
      parameters: { query: { limit: number } }
      responses: { 200: Json<number[]> }
    }
  }
}>()
scoped.get('/scoped', { params: { query: { locale: 'en', limit: 5 } } })
// @ts-expect-error the parent locale parameter still applies
scoped.get('/scoped', { params: { query: { limit: 5 } } })
// @ts-expect-error the operation overrides the inherited limit type
scoped.get('/scoped', { params: { query: { locale: 'en', limit: '5' } } })

const filtered = createOpenAPIClient<{
  '/results': {
    get: {
      parameters: { query: { filter: { enabled: boolean } } }
      responses: { 200: Json<{ count: number }> }
    }
  }
}>({ querySerializer: query => 'filter=' + encodeURIComponent(JSON.stringify(query.filter)) })
const filters = { query: { filter: { enabled: true } } }
const counts: Promise<{ count: number }> = filtered.get('/results', { params: filters })
void counts
filtered.response.get('/results', { params: filters, querySerializer: () => 'enabled=1' })
// @ts-expect-error serializers must return query strings
filtered.get('/results', { params: filters, querySerializer: () => 1 })
// @ts-expect-error a custom serializer does not relax the operation type
filtered.get('/results', { params: { query: { filter: { enabled: 1 } } } })
// @ts-expect-error mapping page values requires a callable projection
paginate<Page, string, string[]>(api.client, '/users', { getItems: 42, getNextPage: page => page.next })

const liteResult: Promise<number | undefined> = requestJSON<number>('/result', { method: 'GET' })
void liteResult
// @ts-expect-error Lite only accepts supported JSON methods
requestJSON('/result', { method: 'PUTT' })
