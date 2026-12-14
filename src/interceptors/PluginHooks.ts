import type { RequestContext } from '../core/RequestContext'
import { isPromiseLike } from '../utils/isPromiseLike'

export interface RetryDecision {
  retry: boolean
  delay?: number
}

export interface HookOptions {
  /**
   * Higher priority hooks run first.
   *
   * @default 0
   */
  priority?: number

  /** @internal Response hooks may opt out when they never inspect raw. */
  requiresRawResponse?: boolean
}

export type HookDisposer = () => void

export type RequestHook = (
  context: RequestContext<unknown>
) => void | Promise<void>

export type RetryHook = (
  context: RequestContext<unknown>,
  attempt: number
) => RetryDecision | undefined | Promise<RetryDecision | undefined>

/**
 * Internal plugin lifecycle manager.
 *
 * Hook order is calculated when registrations change so the hot request path
 * can iterate a stable array without allocating and sorting per request.
 */
export class PluginHooks {
  readonly requestHooks = new HookRegistry<RequestHook>()

  readonly transportHooks = new HookRegistry<RequestHook>()

  readonly responseHooks = new HookRegistry<RequestHook>()

  readonly errorHooks = new HookRegistry<RequestHook>()

  readonly settledHooks = new HookRegistry<RequestHook>()

  readonly retryHooks = new HookRegistry<RetryHook>()

  private rawResponseHooks = 0

  get active(): boolean {
    return (
      this.requestHooks.active ||
      this.transportHooks.active ||
      this.responseHooks.active ||
      this.errorHooks.active ||
      this.settledHooks.active ||
      this.retryHooks.active
    )
  }

  get hasRawResponseHooks(): boolean {
    return this.rawResponseHooks > 0
  }

  onRequest(
    hook: RequestHook,
    options: HookOptions = {}
  ): HookDisposer {
    return this.requestHooks.register(hook, options)
  }

  onResponse(
    hook: RequestHook,
    options: HookOptions = {}
  ): HookDisposer {
    const dispose = this.responseHooks.register(hook, options)

    if (options.requiresRawResponse === false) {
      return dispose
    }

    this.rawResponseHooks += 1
    let active = true

    return () => {
      dispose()

      if (active) {
        active = false
        this.rawResponseHooks -= 1
      }
    }
  }

  onTransport(
    hook: RequestHook,
    options: HookOptions = {}
  ): HookDisposer {
    return this.transportHooks.register(hook, options)
  }

  onError(
    hook: RequestHook,
    options: HookOptions = {}
  ): HookDisposer {
    return this.errorHooks.register(hook, options)
  }

  onRetry(
    hook: RetryHook,
    options: HookOptions = {}
  ): HookDisposer {
    return this.retryHooks.register(hook, options)
  }

  onSettled(
    hook: RequestHook,
    options: HookOptions = {}
  ): HookDisposer {
    return this.settledHooks.register(hook, options)
  }

  runSettled(context: RequestContext<unknown>): void | Promise<void> {
    return runSettledHooks(
      this.settledHooks.values(),
      context
    )
  }

  resolveRetry(
    context: RequestContext<unknown>,
    attempt: number
  ): RetryDecision | Promise<RetryDecision> {
    return resolveRetryHooks(
      this.retryHooks.values(),
      context,
      attempt
    )
  }
}

const NO_RETRY_DECISION: RetryDecision = {
  retry: false,
  delay: 0
}

/** Transport hooks alone stop once an earlier hook supplies a response. */
export function runHooks(
  hooks: readonly RequestHook[],
  context: RequestContext<unknown>,
  transport = false,
  startIndex = 0
): void | Promise<void> {
  if (startIndex === 0 && hooks.length === 1) {
    return hooks[0]?.(context)
  }

  for (let index = startIndex; index < hooks.length; index += 1) {
    const result = hooks[index]?.(context)

    if (isPromiseLike(result)) {
      return Promise.resolve(result).then(() => {
        return transport && context.response
          ? undefined
          : runHooks(hooks, context, transport, index + 1)
      })
    }

    if (transport && context.response) {
      return
    }
  }
}

function runSettledHooks(
  hooks: readonly RequestHook[],
  context: RequestContext<unknown>,
  startIndex = 0
): void | Promise<void> {
  for (let index = startIndex; index < hooks.length; index += 1) {
    try {
      const result = hooks[index]?.(context)

      if (isPromiseLike(result)) {
        return Promise.resolve(result)
          .catch(ignoreSettledError)
          .then(() => {
            return runSettledHooks(hooks, context, index + 1)
          })
      }
    } catch {
      // Final observers are isolated from each other and the request result.
    }
  }
}

function resolveRetryHooks(
  hooks: readonly RetryHook[],
  context: RequestContext<unknown>,
  attempt: number,
  startIndex = 0
): RetryDecision | Promise<RetryDecision> {
  for (let index = startIndex; index < hooks.length; index += 1) {
    const result = hooks[index]?.(context, attempt)

    if (isPromiseLike(result)) {
      return Promise.resolve(result).then(decision => {
        return decision ?? resolveRetryHooks(
          hooks,
          context,
          attempt,
          index + 1
        )
      })
    }

    if (result) {
      return result
    }
  }

  return NO_RETRY_DECISION
}

function ignoreSettledError(): void {}

interface HookEntry<Hook> {
  hook: Hook
  priority: number
}

class HookRegistry<Hook> {
  private readonly hooks = new Set<HookEntry<Hook>>()

  private orderedHooks: Hook[] = []

  get active(): boolean {
    return this.orderedHooks.length > 0
  }

  register(
    hook: Hook,
    options: HookOptions
  ): HookDisposer {
    const entry = { hook, priority: normalizePriority(options.priority) }
    this.hooks.add(entry)
    this.refreshOrder()

    return () => {
      if (this.hooks.delete(entry)) {
        this.refreshOrder()
      }
    }
  }

  values(): readonly Hook[] {
    return this.orderedHooks
  }

  private refreshOrder(): void {
    // Stable sort keeps insertion order for equal priorities.
    this.orderedHooks = [...this.hooks]
      .sort((first, second) => second.priority - first.priority)
      .map(entry => entry.hook)
  }
}

function normalizePriority(priority?: number): number {
  return Number.isFinite(priority) ? priority ?? 0 : 0
}
