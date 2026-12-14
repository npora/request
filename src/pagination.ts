import type { Client } from './client'
import { RequestError } from './errors/RequestError'
import type { RequestConfig, RequestURL, StandardSchemaV1 } from './types'
import { throwIfAborted } from './utils/createAbortError'

type Cursor = string | number
type PageConfig = Omit<RequestConfig,
  'url' | 'method' | 'searchParams' | 'responseType' | 'itemSchema' | 'schema' | 'signal' |
  'body' | 'json' | 'form' | 'formData'
>

export interface PaginationOptions<Page, Token extends Cursor = number, Result = Page> {
  /** Defaults to 1 for page numbers. Use null to omit the first cursor. */
  initialPage?: Token | null
  pageParam?: string
  pageSize?: number
  pageSizeParam?: string
  /** Stop after this many pages, even if the server supplies another token. */
  maxPages?: number
  signal?: AbortSignal
  request?: PageConfig & { schema?: StandardSchemaV1<unknown, Page> }
  /** Returning null or undefined ends iteration. Empty strings and zero are valid. */
  getNextPage: (page: Page, index: number) => Token | null | undefined
  /** Map a page to a single value, such as its array of records. */
  getItems?: (page: Page, index: number) => Result
}

function invalid(message: string): never {
  throw new RequestError(message, { code: 'CONFIG_ERROR' })
}

function positiveInteger(value: number): boolean {
  return Number.isSafeInteger(value) && value > 0
}

/** Fetch one JSON page per pull. Does not prefetch or mutate client defaults. */
export async function* paginate<Page, Token extends Cursor = number, Result = Page>(
  client: Pick<Client, 'get'>,
  url: RequestURL,
  options: PaginationOptions<Page, Token, Result> &
    ([Page] extends [Result] ? unknown : { getItems: (page: Page, index: number) => Result })
): AsyncGenerator<Result, void, unknown> {
  if (!options) invalid('Missing pagination options')
  const {
    initialPage = 1, pageParam = 'page', pageSize, pageSizeParam = 'pageSize',
    maxPages = 1000, signal, request, getNextPage, getItems
  } = options

  if (!positiveInteger(maxPages) ||
      (pageSize !== undefined && !positiveInteger(pageSize)) ||
      typeof pageParam !== 'string' || !pageParam ||
      typeof pageSizeParam !== 'string' || !pageSizeParam || pageParam === pageSizeParam ||
      typeof getNextPage !== 'function' || (getItems !== undefined && typeof getItems !== 'function')) {
    invalid('Invalid pagination options')
  }

  const seen = new Set<string>()
  let token: Cursor | null | undefined = initialPage
  const config = { url, signal }
  for (let index = 0; index < maxPages; index++) {
    throwIfAborted(config)
    if (token != null) {
      if (typeof token !== 'string' && !Number.isFinite(token)) {
        invalid('Expected a string or finite number as a pagination token')
      }
      const key = String(token)
      if (seen.has(key)) invalid('Repeated pagination token')
      seen.add(key)
    }
    // Explicit undefined suppresses a stale cursor inherited from client defaults.
    const query = {
      ...request?.query,
      [pageParam]: token ?? undefined,
      ...(pageSize === undefined ? {} : { [pageSizeParam]: pageSize })
    }

    const page = await client.get<Page>(url, {
      // Keep inherited transport settings, but never replay a default body
      // or treat an error as a page unless the caller opts in for this loop.
      ...(request?.validateStatus ? {} : { throwHttpErrors: true }),
      ...request, body: undefined, query, responseType: 'json', ...(signal && { signal })
    })
    throwIfAborted(config)
    yield getItems ? getItems(page, index) : page as unknown as Result

    if (index + 1 === maxPages) return
    throwIfAborted(config)
    token = getNextPage(page, index)
    if (token == null) return
  }
}
