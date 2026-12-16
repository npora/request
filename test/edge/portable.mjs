import { createClient } from '../../dist/index.js'

const client = createClient({
  baseURL: 'https://example.invalid',
  fetch: async request => {
    const url = new URL(request.url ?? request)
    return Response.json({ path: url.pathname, page: url.searchParams.get('page') })
  }
})
const data = await client.get('/users', { query: { page: 2 } })
if (data.path !== '/users' || data.page !== '2') throw Error('Unexpected decoded result')
const controller = new AbortController()
controller.abort()
try {
  await client.get('/users', { signal: controller.signal })
  throw Error('Expected abort')
} catch (error) {
  if (error.code !== 'ABORT_ERROR') throw error
}
console.log('Portable smoke checks passed')
