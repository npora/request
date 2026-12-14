import { expect, test } from '@playwright/test'

test('IndexedDB reconnects the same store after another tab deletes its database', async ({ page, context }) => {
  const other = await context.newPage()
  await Promise.all([page.goto('/'), other.goto('/')])
  const name = await page.evaluate(() => 'npora-tab-' + crypto.randomUUID())
  const store = await page.evaluateHandle(async databaseName => {
    const { IndexedDBCacheStore } = await import('/dist/index.js')
    return new IndexedDBCacheStore(indexedDB, { databaseName })
  }, name)

  const remove = () => other.evaluate(databaseName => new Promise<void>((resolve, reject) => {
    const request = indexedDB.deleteDatabase(databaseName)
    request.onblocked = () => reject(new Error('Another tab retained its database connection'))
    request.onerror = () => reject(request.error)
    request.onsuccess = () => resolve()
  }), name)

  try {
    for (const data of ['original', 'reconnected']) {
      await store.evaluate((cache, data) => cache.set('profile', {
        data, expiresAt: Infinity, status: 200, statusText: 'OK', headers: [], tags: []
      }), data)
      const value = await other.evaluate(async databaseName => {
        const { IndexedDBCacheStore } = await import('/dist/index.js')
        const observer = new IndexedDBCacheStore(indexedDB, { databaseName })
        try {
          return (await observer.get('profile'))?.data
        } finally {
          await observer.close()
        }
      }, name)
      expect(value).toBe(data)
      // The handle stays alive across versionchange. No refresh or explicit close.
      await remove()
      expect(await store.evaluate(cache => cache.get('profile'))).toBeUndefined()
      expect(await store.evaluate(async cache => (await cache.getUsage()).entries)).toBe(0)
    }
  } finally {
    await store.evaluate(cache => cache.close())
    await store.dispose()
    await remove()
    await other.close()
  }
})
