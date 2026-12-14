import { expect, test } from '@playwright/test'

test('optional entry points retain decoded limits, status and page order', async ({ page }) => {
  await page.goto('/')
  const result = await page.evaluate(async () => {
    const { requestJSON } = await import('/dist/lite.js')
    const { createOpenAPIClient } = await import('/dist/openapi.js')
    const { paginate } = await import('/dist/pagination.js')
    const api = createOpenAPIClient({ baseURL: '/api' })
    const error = await api.response.get('/error')
    const pages = []
    for await (const item of paginate(api.client, '/echo', {
      maxPages: 2,
      getNextPage: (_, i) => i + 2
    })) pages.push(item.query.page)
    const url = '/api/compressed-json'
    const data = await requestJSON(url, { maxResponseSize: 11 })
    const code = await requestJSON(url, { maxResponseSize: 10 }).catch(e => e.code)
    return { pages, data, code, status: error.status }
  })
  expect(result).toEqual({
    pages: ['1', '2'], data: { ok: true }, code: 'RESPONSE_TOO_LARGE', status: 422
  })
})
