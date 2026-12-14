import { expect, test } from '@playwright/test'

test('a route change during offline mode sends only the current read and retains app interceptors', async ({ page, context }) => {
  await page.goto('/')
  const run = await page.evaluateHandle(async () => {
    const { createClient } = await import('/dist/index.js')
    const { createRequestScope } = await import('/dist/scope.js')
    const { offlinePlugin } = await import('/dist/offline.js')
    const { diagnosticsPlugin } = await import('/dist/diagnostics.js')
    return async () => {
      const events: string[] = []
      const api = createClient({ baseURL: '/api' })
      const appId = api.interceptors.request.use(config => ({
        ...config, headers: { 'x-route': 'current' }
      }))
      api.use({ name: 'temporary', install({ interceptors }) {
        interceptors.request.eject(appId)
      } }).unuse('temporary')
      api.use(diagnosticsPlugin(event => { events.push(event.errorCode ?? 'ok') }))
        .use(offlinePlugin({ timeout: 10000 }))
      const old = createRequestScope()
      const previous = old.run(signal => api.get('/echo?old=1', { signal })).catch(error => error.code)
      const writeError = await api.post('/echo').catch(error => error.code)
      old.abort()
      const oldError = await previous
      const next = api.get('/echo?new=1')
      document.body.dataset.queued = 'yes'
      const result = await next
      return { oldError, writeError, header: result.headers['x-route'], events: events.sort() }
    }
  })
  const requests: string[] = []
  page.on('request', request => {
    const url = new URL(request.url())
    if (url.pathname === '/api/echo') requests.push(request.method() + url.search)
  })
  await context.setOffline(true)
  try {
    await page.waitForFunction(() => !navigator.onLine)
    const result = run.evaluate(task => task())
    await expect(page.locator('body')).toHaveAttribute('data-queued', 'yes')
    await context.setOffline(false)
    expect(await result).toEqual({
      oldError: 'ABORT_ERROR', writeError: 'NETWORK_ERROR', header: 'current',
      events: ['ABORT_ERROR', 'NETWORK_ERROR', 'ok']
    })
    expect(requests).toEqual(['GET?new=1'])
  } finally {
    await context.setOffline(false)
    await run.dispose()
  }
})
