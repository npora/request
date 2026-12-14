import { isRequestError, type RequestErrorCode } from './errors/RequestError'
import type { Plugin } from './plugins/Plugin'
import type { HttpMethod } from './types'

export interface RequestDiagnostic {
  readonly method: HttpMethod
  readonly durationMs: number
  /** Retry decisions, including a retry cancelled while waiting. */
  readonly retries: number
  readonly cacheHit: boolean
  readonly background: boolean
  readonly rateLimitWaitMs: number
  readonly status?: number
  readonly errorCode?: RequestErrorCode | 'UNKNOWN'
}

/** One detached, payload-free snapshot per settled pipeline; no global history. */
export function diagnosticsPlugin(
  observe: (event: RequestDiagnostic) => unknown
): Plugin {
  return {
    name: 'diagnostics',
    install({ hooks }) {
      hooks.onSettled(context => {
        const error = context.error
        const known = isRequestError(error)
        const event: RequestDiagnostic = {
          method: context.config.method ?? 'GET',
          durationMs: Math.max(0, (context.endTime ?? Date.now()) - context.startTime),
          retries: context.attempt,
          cacheHit: context.cacheHit,
          background: context.background,
          rateLimitWaitMs: context.rateLimitWaitTime,
          status: known ? error.status : context.response?.status,
          errorCode: known ? error.code : context.response && error === undefined ? undefined : 'UNKNOWN'
        }
        // Settled hooks isolate throws. Never wait on an asynchronous exporter.
        const result = observe(event)
        if (result != null) void Promise.resolve(result).catch(() => {})
      })
    }
  }
}
