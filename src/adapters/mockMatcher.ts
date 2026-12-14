import type { MockRequestMatcher, MockURLMatcher } from './MockAdapter'
import type { RequestConfig, QueryParams } from '../types'

export function normalizeMatcher(
  matcher: MockURLMatcher | MockRequestMatcher
): MockRequestMatcher {
  if (typeof matcher === 'string' || matcher instanceof RegExp) {
    return {
      url: matcher
    }
  }

  return matcher
}

export function matchesRequest(
  matcher: MockRequestMatcher,
  config: RequestConfig
): boolean {
  return (
    matchesURL(matcher.url, String(config.url)) &&
    matchesQuery(matcher.query, config.query) &&
    matchesSearchParams(matcher.searchParams, config.searchParams) &&
    matchesHeaders(matcher.headers, config.headers)
  )
}

function matchesURL(matcher: MockURLMatcher, url: string): boolean {
  if (typeof matcher === 'string') {
    return matcher === url
  }

  matcher.lastIndex = 0
  return matcher.test(url)
}

function matchesQuery(
  expected?: QueryParams,
  actual?: QueryParams
): boolean {
  if (!expected) {
    return true
  }

  return normalizeQuery(expected) === normalizeQuery(actual)
}

function normalizeQuery(query?: QueryParams): string {
  if (!query) {
    return '[]'
  }

  const entries: Array<[string, string]> = []

  for (const key of Object.keys(query).sort()) {
    const value = query[key]
    const values = Array.isArray(value) ? value : [value]

    for (const item of values) {
      if (item !== undefined) {
        entries.push([key, item === null ? '' : String(item)])
      }
    }
  }

  return JSON.stringify(entries)
}

function matchesSearchParams(
  expected?: URLSearchParams,
  actual?: URLSearchParams
): boolean {
  if (!expected) {
    return true
  }

  return JSON.stringify([...expected.entries()]) ===
    JSON.stringify([...(actual?.entries() ?? [])])
}

function matchesHeaders(
  expected?: HeadersInit,
  actual?: HeadersInit
): boolean {
  if (!expected) {
    return true
  }

  const expectedHeaders = new Headers(expected)
  const actualHeaders = new Headers(actual)

  for (const [name, value] of expectedHeaders.entries()) {
    if (actualHeaders.get(name) !== value) {
      return false
    }
  }

  return true
}
