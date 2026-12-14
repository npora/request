import { isRequestError } from '../errors'

export function parseServerRetryDelay(error: unknown): number | undefined {
  if (!isRequestError(error)) {
    return undefined
  }

  const timing = getServerRetryTiming(error.response?.headers)

  if (!timing) {
    return undefined
  }

  const { value, allowTimestamp } = timing

  if (/^\d+$/.test(value)) {
    let delay = Number(value) * 1000

    if (
      allowTimestamp &&
      delay >= Date.parse('2024-01-01T00:00:00Z')
    ) {
      delay -= Date.now()
    }

    return Math.max(0, delay)
  }

  if (
    !value.includes(':') ||
    !/^(Mo|T[uh]|We|Fr|S[au])/.test(value)
  ) {
    return undefined
  }

  const date = Date.parse(value)

  if (Number.isNaN(date)) {
    return undefined
  }

  return Math.max(0, date - Date.now())
}

function getServerRetryTiming(
  headers: Headers | undefined
): { value: string; allowTimestamp: boolean } | undefined {
  if (!headers) {
    return undefined
  }

  const retryAfter = headers.get('retry-after')

  if (retryAfter !== null) {
    return { value: retryAfter, allowTimestamp: false }
  }

  const rateLimitReset = headers.get('ratelimit-reset')

  if (rateLimitReset !== null) {
    return { value: rateLimitReset, allowTimestamp: true }
  }

  const rateLimitRetryAfter = headers.get('x-ratelimit-retry-after')

  if (rateLimitRetryAfter !== null) {
    return { value: rateLimitRetryAfter, allowTimestamp: false }
  }

  const rateLimitResetAlias =
    headers.get('x-ratelimit-reset') ??
    headers.get('x-rate-limit-reset')

  return rateLimitResetAlias === null
    ? undefined
    : { value: rateLimitResetAlias, allowTimestamp: true }
}
