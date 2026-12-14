import { describe, expect, it, vi } from 'vitest'
import { createClient } from '../src/client'
import { paginate } from '../src/pagination'

type Page = { next?: string, rows: number[] }

describe('paginate', () => {
  it('omits the initial cursor and fetches only on demand', async () => {
    const fetch = vi.fn(async (_url: unknown) => Response.json({ rows: [1], next: 'a&b' }))
    const client = createClient({ fetch })
    const query = { locale: 'en' }
    const getNextPage = vi.fn((page: Page) => page.next)
    const pages = paginate<Page, string, number[]>(client, '/list', {
      initialPage: null, pageParam: 'cursor', pageSize: 10, request: { query },
      getNextPage, getItems: page => page.rows
    })
    expect(fetch).not.toHaveBeenCalled()
    expect((await pages.next()).value).toEqual([1])
    expect(String(fetch.mock.calls[0]![0])).toBe('/list?locale=en&pageSize=10')
    expect(getNextPage).not.toHaveBeenCalled()
    await pages.next()
    expect(String(fetch.mock.calls[1]![0])).toBe('/list?locale=en&cursor=a%26b&pageSize=10')
    await pages.return()
    expect(fetch).toHaveBeenCalledTimes(2)
    expect(getNextPage).toHaveBeenCalledOnce()
    expect(query).toEqual({ locale: 'en' })
  })

  it('suppresses an inherited initial cursor and keeps empty tokens', async () => {
    const fetch = vi.fn(async (_url: unknown) => Response.json({}))
    const client = createClient({ fetch, query: { cursor: 'stale' } })
    const pages = paginate<unknown, string>(client, '/list', {
      initialPage: null, pageParam: 'cursor', getNextPage: () => ''
    })
    await pages.next()
    await pages.next()
    expect(fetch.mock.calls.map(([url]) => String(url))).toEqual(['/list', '/list?cursor='])
    await expect(pages.next()).rejects.toMatchObject({ code: 'CONFIG_ERROR' })
  })

  it('detects cycles, including zero, before sending duplicate requests', async () => {
    const fetch = vi.fn(async () => Response.json({}))
    const pages = paginate(createClient({ fetch }), '/list', {
      getNextPage: (_, index) => index === 0 ? 0 : 1
    })
    await pages.next()
    await pages.next()
    await expect(pages.next()).rejects.toMatchObject({ code: 'CONFIG_ERROR' })
    expect(fetch).toHaveBeenCalledTimes(2)
  })

  it('ends on nullish tokens or the page limit', async () => {
    for (const end of [null, undefined, 3]) {
      const fetch = vi.fn(async () => Response.json({}))
      const pages = paginate(createClient({ fetch }), '/list', {
        maxPages: end == null ? 3 : 2, getNextPage: (_, index) => index === 0 ? 2 : end
      })
      await pages.next()
      await pages.next()
      expect((await pages.next()).done).toBe(true)
      expect(fetch).toHaveBeenCalledTimes(2)
    }
  })

  it('honors cancellation between requests and during dispatch', async () => {
    for (const pending of [true, false]) {
      const controller = new AbortController()
      const fetch = vi.fn(async () => {
        if (pending) controller.abort()
        return Response.json({})
      })
      const pages = paginate(createClient({ fetch }), '/list', {
        signal: controller.signal, getNextPage: () => 2
      })
      if (!pending) {
        await pages.next()
        controller.abort()
      }
      await expect(pages.next()).rejects.toMatchObject({ code: 'ABORT_ERROR' })
      expect(fetch).toHaveBeenCalledOnce()
    }
  })

  it.each([0, -1, 1.5, Infinity])('rejects invalid limits (%i)', async maxPages => {
    const fetch = vi.fn()
    const pages = paginate(createClient({ fetch }), '/list', { maxPages, getNextPage: () => 1 })
    await expect(pages.next()).rejects.toMatchObject({ code: 'CONFIG_ERROR' })
    expect(fetch).not.toHaveBeenCalled()
  })
})
