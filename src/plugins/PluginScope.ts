import type {
  HookDisposer,
  HookOptions,
  PluginHooks
} from '../interceptors/PluginHooks'
import type {
  Interceptor,
  InterceptorManager,
  InterceptorOptions
} from '../interceptors'
import type { NporaResponse, RequestConfig } from '../types'
import type {
  PluginCleanup,
  PluginContext,
  PluginHookManager,
  PluginInterceptorManager
} from './Plugin'

interface PluginInterceptors {
  request: InterceptorManager<RequestConfig>
  response: InterceptorManager<NporaResponse>
  error: InterceptorManager<unknown>
}

export interface PluginScope {
  context: PluginContext

  addCleanup(cleanup: PluginCleanup): void

  cleanup(): void
}

/**
 * Create an isolated registration scope for one plugin.
 */
export function createPluginScope(
  interceptors: PluginInterceptors,
  hooks: PluginHooks,
  dispatch: PluginContext['dispatch'],
  priority = 0
): PluginScope {
  const cleanups: PluginCleanup[] = []

  const context: PluginContext = {
    interceptors: {
      request: createScopedInterceptor(
        interceptors.request,
        priority,
        cleanups
      ),
      response: createScopedInterceptor(
        interceptors.response,
        priority,
        cleanups
      ),
      error: createScopedInterceptor(
        interceptors.error,
        priority,
        cleanups
      )
    },
    hooks: createScopedHooks(hooks, priority, cleanups),
    dispatch
  }

  return {
    context,

    addCleanup(cleanup) {
      cleanups.push(once(cleanup))
    },

    cleanup() {
      let firstError: unknown

      for (const cleanup of [...cleanups].reverse()) {
        try {
          cleanup()
        } catch (error) {
          firstError ??= error
        }
      }

      cleanups.length = 0

      if (firstError !== undefined) {
        throw firstError
      }
    }
  }
}

function createScopedInterceptor<T>(
  manager: InterceptorManager<T>,
  pluginPriority: number,
  cleanups: PluginCleanup[]
): PluginInterceptorManager<T> {
  const ids = new Set<number>()

  cleanups.push(() => {
    for (const id of ids) {
      manager.eject(id)
    }

    ids.clear()
  })

  return {
    use(
      interceptor: Interceptor<T>,
      options: InterceptorOptions = {}
    ): number {
      const id = manager.use(interceptor, {
        priority: options.priority ?? pluginPriority
      })

      ids.add(id)

      return id
    },

    eject(id: number): void {
      if (ids.delete(id)) manager.eject(id)
    }
  }
}

function createScopedHooks(
  hooks: PluginHooks,
  pluginPriority: number,
  cleanups: PluginCleanup[]
): PluginHookManager {
  function scoped<T>(register: (hook: T, options: HookOptions) => HookDisposer) {
    return (hook: T, options?: HookOptions) => {
      const dispose = once(register.call(hooks, hook, {
        ...options,
        priority: options?.priority ?? pluginPriority
      }))
      cleanups.push(dispose)
      return dispose
    }
  }

  return {
    onRequest: scoped(hooks.onRequest),
    onTransport: scoped(hooks.onTransport),
    onResponse: scoped(hooks.onResponse),
    onError: scoped(hooks.onError),
    onSettled: scoped(hooks.onSettled),
    onRetry: scoped(hooks.onRetry)
  }
}

function once(cleanup: PluginCleanup): PluginCleanup {
  let active = true

  return () => {
    if (!active) {
      return
    }

    active = false
    cleanup()
  }
}
